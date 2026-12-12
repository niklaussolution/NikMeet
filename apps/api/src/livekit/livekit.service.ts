import { Injectable, Logger } from '@nestjs/common';
import { AccessToken, DataPacket_Kind, RoomServiceClient, TrackSource, TrackType, WebhookReceiver } from 'livekit-server-sdk';

export interface MediaTokenInput {
  roomName: string;
  identity: string;
  name: string;
  isHost: boolean;
  /** Participants may share their screen only when the meeting allows it. */
  allowScreenShare: boolean;
  /** No microphone (the host used "Mute all"). */
  micBlocked?: boolean;
  metadata: Record<string, unknown>;
  /** Public per-participant attributes every client can read (role, type). */
  attributes: Record<string, string>;
}

/** Room-wide state clients read from the room metadata. */
export interface RoomState {
  chatEnabled: boolean;
  locked: boolean;
  /** Identity the host pinned for everyone, or null. Lives only in the room. */
  spotlight?: string | null;
  /** Whiteboard shown to everyone instead of the video. Lives only in the room. */
  board?: boolean;
  /** Participants may draw on the whiteboard (host and co-hosts always can). */
  boardDraw?: boolean;
  /** Participants may draw on a shared screen (host and co-hosts always can). */
  annotateAll?: boolean;
  /**
   * "Mute all" is on: participants (not the host or co-hosts) may not publish a
   * microphone until the host or a co-host turns it off ("Unmute all").
   */
  micsOff?: boolean;
}

export type MediaKind = 'microphone' | 'camera';

/** All LiveKit access goes through here; secrets never reach the browser. */
@Injectable()
export class LivekitService {
  private readonly log = new Logger(LivekitService.name);
  private readonly apiKey = required('LIVEKIT_API_KEY');
  private readonly apiSecret = required('LIVEKIT_API_SECRET');
  /** Server-to-server URL (http/https). */
  private readonly apiUrl = (process.env.LIVEKIT_URL ?? 'ws://localhost:17880').replace(/^ws/, 'http');
  /** URL the browser connects to (ws/wss). */
  readonly publicUrl = process.env.LIVEKIT_PUBLIC_URL ?? process.env.LIVEKIT_URL ?? 'ws://localhost:17880';
  readonly rooms = new RoomServiceClient(this.apiUrl, this.apiKey, this.apiSecret);
  private readonly webhook = new WebhookReceiver(this.apiKey, this.apiSecret);

  async createToken(input: MediaTokenInput): Promise<string> {
    const at = new AccessToken(this.apiKey, this.apiSecret, {
      identity: input.identity,
      name: input.name,
      ttl: '15m', // only needs to last until connected; LiveKit refreshes it for reconnects
      metadata: JSON.stringify(input.metadata),
      attributes: input.attributes,
    });
    const sources = mediaSources(input.isHost || input.allowScreenShare, !input.micBlocked);
    at.addGrant({
      roomJoin: true,
      room: input.roomName,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      canPublishSources: sources,
      canUpdateOwnMetadata: false,
    });
    return at.toJwt();
  }

  /** Idempotent: creating an existing room returns it unchanged. */
  async ensureRoom(roomName: string, maxParticipants: number, state: RoomState) {
    await this.rooms.createRoom({
      name: roomName,
      maxParticipants,
      emptyTimeout: 10 * 60,
      departureTimeout: 60,
      metadata: JSON.stringify(state),
    });
    // createRoom does not change an existing room, so push the current state too.
    await this.setRoomState(roomName, state);
  }

  /** The room's current state, or {} when the room does not exist. */
  async getRoomState(roomName: string): Promise<Partial<RoomState>> {
    try {
      const [room] = await this.rooms.listRooms([roomName]);
      return room?.metadata ? JSON.parse(room.metadata) : {};
    } catch {
      return {};
    }
  }

  /**
   * Allows or blocks one connected person's microphone (for "Mute all").
   * Permissions are replaced as a whole, so the rest is set as at join.
   * Blocking also stops a microphone that is on. False if not connected.
   */
  async setMicAllowed(roomName: string, identity: string, allowed: boolean, screenShare: boolean): Promise<boolean> {
    try {
      await this.rooms.updateParticipant(roomName, identity, {
        permission: {
          canSubscribe: true,
          canPublish: true,
          canPublishData: true,
          canPublishSources: mediaSources(screenShare, allowed),
          canUpdateMetadata: false,
        },
      });
    } catch {
      return false;
    }
    if (!allowed) await this.muteTrack(roomName, identity, 'microphone');
    return true;
  }

  /** Merges into the room's current state, so a partial update keeps the rest (e.g. the spotlight). */
  async setRoomState(roomName: string, state: Partial<RoomState>) {
    try {
      const [room] = await this.rooms.listRooms([roomName]);
      let current: Partial<RoomState> = {};
      try {
        current = room?.metadata ? JSON.parse(room.metadata) : {};
      } catch {
        /* not ours: replace */
      }
      await this.rooms.updateRoomMetadata(roomName, JSON.stringify({ ...current, ...state }));
    } catch (e) {
      this.log.debug(`updateRoomMetadata(${roomName}) ignored: ${(e as Error).message}`);
    }
  }

  /** Sends a server-originated message; clients trust only packets without a sender. */
  async broadcast(roomName: string, topic: string, payload: unknown) {
    try {
      await this.rooms.sendData(roomName, new TextEncoder().encode(JSON.stringify(payload)), DataPacket_Kind.RELIABLE, { topic });
    } catch (e) {
      this.log.debug(`sendData(${roomName}) ignored: ${(e as Error).message}`);
    }
  }

  /** Updates public attributes of a connected participant. Returns false if not connected. */
  async setAttributes(roomName: string, identity: string, attributes: Record<string, string>): Promise<boolean> {
    try {
      await this.rooms.updateParticipant(roomName, identity, { attributes });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Mutes a participant's published microphone or camera. Only the person
   * themselves can turn it back on (LiveKit does not allow remote unmute).
   * Returns false when they are not connected or have nothing published.
   */
  async muteTrack(roomName: string, identity: string, kind: MediaKind): Promise<boolean> {
    let info;
    try {
      info = await this.rooms.getParticipant(roomName, identity);
    } catch {
      return false;
    }
    const wanted = kind === 'microphone' ? TrackSource.MICROPHONE : TrackSource.CAMERA;
    const tracks = info.tracks.filter(
      (t) => t.source === wanted || (t.source === TrackSource.UNKNOWN && t.type === (kind === 'microphone' ? TrackType.AUDIO : TrackType.VIDEO)),
    );
    let muted = false;
    for (const t of tracks) {
      if (t.muted) continue;
      await this.rooms.mutePublishedTrack(roomName, identity, t.sid, true);
      muted = true;
    }
    return muted || tracks.length > 0;
  }

  async listParticipants(roomName: string) {
    try {
      return await this.rooms.listParticipants(roomName);
    } catch {
      return [];
    }
  }

  async deleteRoom(roomName: string) {
    try {
      await this.rooms.deleteRoom(roomName);
    } catch (e) {
      this.log.debug(`deleteRoom(${roomName}) ignored: ${(e as Error).message}`);
    }
  }

  async listIdentities(roomName: string): Promise<string[] | null> {
    try {
      return (await this.rooms.listParticipants(roomName)).map((p) => p.identity);
    } catch {
      return null; // room does not exist (anymore)
    }
  }

  async removeParticipant(roomName: string, identity: string) {
    try {
      await this.rooms.removeParticipant(roomName, identity);
    } catch {
      // not connected: nothing to remove
    }
  }

  receiveWebhook(rawBody: string, authHeader?: string) {
    return this.webhook.receive(rawBody, authHeader);
  }
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} must be set`);
  return v;
}

/** What a person may publish: camera, plus microphone and screen share when allowed. */
function mediaSources(screenShare: boolean, microphone: boolean): TrackSource[] {
  const sources = [TrackSource.CAMERA];
  if (microphone) sources.push(TrackSource.MICROPHONE);
  if (screenShare) sources.push(TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO);
  return sources;
}
