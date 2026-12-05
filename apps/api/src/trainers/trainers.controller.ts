import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard, CurrentUser } from "../auth/auth.guard";
import type { SessionUser } from "../auth/auth.service";
import {
  AssignClassDto,
  CreateTrainerDto,
  UpdateTrainerDto,
} from "./trainers.dto";
import { TrainersService } from "./trainers.service";

/** Admin only (AuthGuard's default). */
@Controller("trainers")
@UseGuards(AuthGuard)
export class TrainersController {
  constructor(private readonly trainers: TrainersService) {}

  @Get()
  list() {
    return this.trainers.list();
  }

  @Post()
  create(@Body() dto: CreateTrainerDto, @CurrentUser() user: SessionUser) {
    return this.trainers.create(dto, user);
  }

  @Patch(":id")
  update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateTrainerDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.trainers.update(id, dto, user);
  }

  /** Classes made from an admin login that still need a trainer. */
  @Get("unassigned-classes")
  unassigned() {
    return this.trainers.unassignedClasses();
  }

  @Post(":id/assign-class")
  @HttpCode(200)
  assign(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AssignClassDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.trainers.assignClass(id, dto.seriesId, user);
  }
}
