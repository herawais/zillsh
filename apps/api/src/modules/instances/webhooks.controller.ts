import {
  Controller,
  HttpCode,
  Param,
  Post,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../auth/guards.js';
import { WebhookResultDto } from './dto.js';
import { UpdatesService } from './updates.service.js';

@ApiTags('instances')
@Controller('webhooks/repositories')
export class WebhooksController {
  constructor(private readonly updates: UpdatesService) {}

  @Public()
  @Post(':repositoryId')
  @HttpCode(200)
  @ApiOkResponse({
    type: WebhookResultDto,
    description:
      'Verified: a ping, a push that queued or joined an update, or an event ignored (another branch, a deleted branch, Update on push off)',
  })
  @ApiUnauthorizedResponse({
    description:
      "X-Hub-Signature-256 is missing or is not the body's HMAC with the repository's secret",
  })
  receive(
    @Param('repositoryId') repositoryId: string,
    @Req() req: RawBodyRequest<Request>,
  ): Promise<WebhookResultDto> {
    return this.updates.handleWebhook(
      repositoryId,
      req.headers,
      req.rawBody,
      req.body,
    );
  }
}
