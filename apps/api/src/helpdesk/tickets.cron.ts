import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { TicketsService } from './tickets.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotifyService } from '../notify/notify.service';

@Injectable()
export class TicketsCron {
  private readonly logger = new Logger(TicketsCron.name);
  constructor(
    private tickets: TicketsService,
    private prisma: PrismaService,
    private notify: NotifyService,
  ) {}

  /** Every 5 minutes: mark tickets that have blown their SLA deadlines. */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async slaSweep() {
    try {
      const r = await this.tickets.runSlaBreachSweep();
      if (r.responseBreaches || r.resolveBreaches) {
        this.logger.warn(`SLA sweep flagged ${r.responseBreaches} response + ${r.resolveBreaches} resolve breaches`);
      }
    } catch (e: any) {
      this.logger.error(`SLA sweep failed: ${e.message ?? e}`);
    }
  }

  /** Every hour: auto-close tickets stuck WAITING_ON_USER for >72h.
   *  Posts a visible comment, flips to CLOSED, and pushes once to the store
   *  so they know (with instructions to reopen if the problem's back). */
  @Cron(CronExpression.EVERY_HOUR)
  async autoCloseDormant() {
    const cutoff = new Date(Date.now() - 72 * 3600 * 1000);
    const stuck = await this.prisma.ticket.findMany({
      where: {
        status: 'WAITING_ON_USER',
        waitingOnUserSinceAt: { lt: cutoff },
      },
      select: { id: true, code: true, reporterId: true, assignedToId: true },
      take: 50,
    });
    for (const t of stuck) {
      try {
        await this.prisma.$transaction([
          this.prisma.ticketComment.create({
            data: {
              ticketId: t.id,
              authorId: t.assignedToId ?? t.reporterId ?? '',
              isInternal: false,
              body: '⏱️ Auto-closed after 72 hours with no reply.\n\nIf this issue came back or we closed too soon, tap "Reopen" and tell us what\'s still wrong.',
            },
          }),
          this.prisma.ticket.update({
            where: { id: t.id },
            data: { status: 'CLOSED', closedAt: new Date() },
          }),
        ]);
        if (t.reporterId) {
          this.notify.sendToUser(t.reporterId, {
            title: `${t.code} closed`,
            body:  'Call auto-closed after 72h of no reply. Tap to reopen if still broken.',
            tag:   `ticket-${t.id}-closed`,
            icon:  '/icons/icon-192.png',
            url:   `/portal/calls/${t.id}`,
          }).catch(() => {});
        }
      } catch (e: any) {
        this.logger.warn(`Auto-close ${t.code} failed: ${e.message ?? e}`);
      }
    }
    if (stuck.length) this.logger.log(`Auto-closed ${stuck.length} dormant tickets`);
  }

  /** Daily @ 09:00: nudge assignee when a repair has been out for >10 days
   *  without a return. One push per repair, per day. */
  @Cron('0 9 * * *')
  async repairOverdueSweep() {
    const cutoff = new Date(Date.now() - 10 * 24 * 3600 * 1000);
    const overdue = await this.prisma.repair.findMany({
      where: {
        dispatchedDate: { lt: cutoff, not: null },
        returnedDate:   null,
        status:         { notIn: ['RETURNED', 'REPLACED', 'WRITTEN_OFF', 'CANCELLED'] },
      },
      select: {
        id: true, code: true, itemDescription: true, technicianName: true,
        dispatchedDate: true,
        ticket: { select: { id: true, assignedToId: true, store: { select: { code: true } } } },
      },
      take: 50,
    });
    for (const r of overdue) {
      const days = Math.floor((Date.now() - r.dispatchedDate!.getTime()) / 86400000);
      const label = r.itemDescription ?? 'item';
      const recipient = r.ticket?.assignedToId;
      if (!recipient) continue;
      try {
        await this.notify.sendToUser(recipient, {
          title: `Repair ${r.code} overdue (${days}d)`,
          body:  `${label} from ${r.ticket?.store?.code ?? 'store'} — collected by ${r.technicianName ?? '?'} ${days} days ago.`,
          tag:   `repair-${r.id}-overdue`,
          icon:  '/icons/icon-192.png',
          url:   `/repairs?id=${r.id}`,
        });
      } catch (e: any) {
        this.logger.warn(`Overdue push for ${r.code} failed: ${e.message ?? e}`);
      }
    }
    if (overdue.length) this.logger.log(`Pushed overdue-repair reminders for ${overdue.length} repairs`);
  }
}
