import type { MeetingStatus } from './meetings';

export type AttendeeType = 'HOST' | 'LISTED' | 'UNLISTED';
export type AttendeeRole = 'HOST' | 'COHOST' | 'PARTICIPANT';
export type Admission = 'WAITING' | 'ADMITTED' | 'DENIED' | 'REMOVED';
export type ConnectionState = 'NEVER_JOINED' | 'WAITING' | 'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED';

/** What the API returns when it issues a LiveKit token. */
export interface MediaGrant {
  serverUrl: string;
  token: string;
  identity: string;
  role: AttendeeRole;
  meeting: { id: string; title: string; chatEnabled: boolean; screenShareEnabled: boolean; hasAttendance?: boolean; scheduledEnd?: string | null };
}

export interface AttendeeStatus {
  attendee: { id: string; displayName: string; email: string; type: AttendeeType; role: AttendeeRole; admission: Admission };
  meeting: { id: string; title: string; status: MeetingStatus; scheduledStart: string; scheduledEnd: string; host: { name: string } };
}

export interface RosterAttendee {
  id: string;
  displayName: string;
  email: string;
  type: AttendeeType;
  role: AttendeeRole;
  admission: Admission;
  connectionState: ConnectionState;
  firstJoinedAt: string | null;
  lastLeftAt: string | null;
  reconnectCount: number;
  participantId: string | null;
  livekitIdentity: string;
  /** Google profile photo, when they joined with Google. */
  avatarUrl?: string | null;
  createdAt: string;
}

export interface Roster {
  meetingStatus: MeetingStatus;
  locked: boolean;
  attendees: RosterAttendee[];
  notJoined: { id: string; name: string; email: string }[];
  seats: { inRoom: number; roomLimit?: number; platform?: number; platformLimit?: number };
}

export const ROLE_LABEL: Record<AttendeeRole, string> = { HOST: 'Host', COHOST: 'Co-host', PARTICIPANT: '' };

export const TYPE_LABEL: Record<AttendeeType, string> = {
  HOST: 'Host',
  LISTED: 'Listed',
  UNLISTED: 'Unlisted guest',
};

export interface DeviceChoices {
  micOn: boolean;
  camOn: boolean;
}
