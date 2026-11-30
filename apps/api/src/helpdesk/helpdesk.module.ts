import { Module } from '@nestjs/common';
import { TicketsController } from './tickets.controller';
import { HelpdeskExternalController } from './helpdesk.controller';
import { PublicHelpdeskController } from './public-api.controller';
import { HelpdeskWebhooksController } from './webhooks.controller';
import { CannedResponsesController } from './canned.controller';
import { CannedResponsesService } from './canned.service';
import { HelpdeskService } from './helpdesk.service';
import { TicketsService } from './tickets.service';
import { HelpdeskAdminService } from './categories.service';
import { TicketsCron } from './tickets.cron';
import { EmailIngestService } from './email-ingest.service';
import { HelpdeskRoutingService } from './routing.service';
import { HelpdeskWebhooksService } from './webhooks.service';
import { BusinessHoursService } from './business-hours.service';
import { HelpdeskV3Service } from './helpdesk-v3.service';
import { HelpdeskV3Controller } from './helpdesk-v3.controller';
import { HelpdeskExportsService } from './exports.service';
import { HelpdeskExportsController } from './exports.controller';
import { LegacyImportService } from './legacy-import.service';
import { LegacyImportController } from './legacy-import.controller';
import { OnCallService } from './oncall.service';
import { OnCallController } from './oncall.controller';
import { DiscoveryModule } from '../discovery/discovery.module';
import { NotifyModule } from '../notify/notify.module';

@Module({
  imports: [DiscoveryModule, NotifyModule],
  controllers: [
    TicketsController, HelpdeskExternalController, PublicHelpdeskController,
    HelpdeskWebhooksController, CannedResponsesController, HelpdeskV3Controller,
    HelpdeskExportsController, LegacyImportController, OnCallController,
  ],
  providers: [
    TicketsService, HelpdeskAdminService, TicketsCron, HelpdeskService,
    EmailIngestService, HelpdeskRoutingService, HelpdeskWebhooksService,
    CannedResponsesService, BusinessHoursService, HelpdeskV3Service,
    HelpdeskExportsService, LegacyImportService, OnCallService,
  ],
  exports: [TicketsService],
})
export class HelpdeskModule {}
