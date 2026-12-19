import type { z } from 'zod';
import { AppError } from '../../common/errors/app-error.js';
import type { Pagination } from '../../common/validation/common.schema.js';
import { paginated, toSkipTake } from '../../common/validation/common.schema.js';
import { prisma } from '../../database/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { recordAudit } from '../audit-logs/audit-log.service.js';
import { requireEnabled } from '../feature-flags/feature-flag.service.js';
import { notify } from '../notifications/notification.service.js';
import type { createTicketSchema, staffListQuery, updateTicketSchema } from './support.schema.js';

type CreateInput = z.infer<typeof createTicketSchema>;
type UpdateInput = z.infer<typeof updateTicketSchema>;
type StaffFilters = Omit<z.infer<typeof staffListQuery>, 'page' | 'pageSize'>;
type Status = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';

const MAX_OPEN_TICKETS = 10;

const ticketSelect = {
  id: true,
  category: true,
  subject: true,
  body: true,
  status: true,
  priority: true,
  appointmentId: true,
  firstResponseAt: true,
  resolvedAt: true,
  closedAt: true,
  lastActivityAt: true,
  createdAt: true,
} as const;

// ───────────────────────────── Requester ─────────────────────────────

export async function createTicket(userId: string, input: CreateInput) {
  await requireEnabled('support_tickets', 'New support tickets are temporarily unavailable');

  const open = await prisma.supportTicket.count({ where: { userId, status: { in: ['OPEN', 'IN_PROGRESS'] } } });
  if (open >= MAX_OPEN_TICKETS) {
    throw AppError.conflict(`You already have ${MAX_OPEN_TICKETS} open tickets`, 'TOO_MANY_OPEN_TICKETS');
  }

  if (input.appointmentId) {
    // Only an appointment the requester took part in, as patient or doctor.
    const appt = await prisma.appointment.findFirst({
      where: { id: input.appointmentId, OR: [{ patient: { userId } }, { doctor: { userId } }] },
      select: { id: true },
    });
    if (!appt) throw AppError.notFound('Appointment');
  }

  return prisma.supportTicket.create({
    data: {
      userId,
      category: input.category,
      subject: input.subject,
      body: input.body,
      appointmentId: input.appointmentId ?? null,
      // Privacy requests are looked at first.
      priority: input.category === 'PRIVACY' ? 'HIGH' : 'MEDIUM',
    },
    select: ticketSelect,
  });
}

export async function listOwnTickets(userId: string, status: Status | undefined, page: Pagination) {
  const where = { userId, ...(status ? { status } : {}) };
  const [items, total] = await Promise.all([
    prisma.supportTicket.findMany({ where, select: ticketSelect, orderBy: { lastActivityAt: 'desc' }, ...toSkipTake(page) }),
    prisma.supportTicket.count({ where }),
  ]);
  return paginated(items, total, page);
}

async function ownTicket(userId: string, id: string) {
  const ticket = await prisma.supportTicket.findFirst({ where: { id, userId }, select: ticketSelect });
  if (!ticket) throw AppError.notFound('Ticket');
  return ticket;
}

export async function getOwnTicket(userId: string, id: string) {
  const ticket = await ownTicket(userId, id);
  const messages = await prisma.supportTicketMessage.findMany({
    where: { ticketId: id, internal: false },
    // Staff appear as "Support", not by name.
    select: { id: true, fromStaff: true, body: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });
  return { ...ticket, messages };
}

export async function replyAsRequester(userId: string, id: string, body: string) {
  const ticket = await ownTicket(userId, id);
  if (ticket.status === 'CLOSED') throw AppError.conflict('This ticket is closed. Please open a new one.', 'TICKET_CLOSED');
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.supportTicketMessage.create({ data: { ticketId: id, authorId: userId, body } });
    await tx.supportTicket.update({
      where: { id },
      // Replying to a resolved ticket reopens it.
      data: { lastActivityAt: now, ...(ticket.status === 'RESOLVED' ? { status: 'OPEN', resolvedAt: null } : {}) },
    });
  });
  return getOwnTicket(userId, id);
}

// ───────────────────────────── Staff ─────────────────────────────

async function isStaff(userId: string) {
  const roles = await prisma.userRole.findMany({ where: { userId, role: { in: ['ADMIN', 'SUPPORT'] } }, select: { role: true } });
  return roles.length > 0;
}

export async function listTickets(staffId: string, filters: StaffFilters, page: Pagination) {
  const where: Prisma.SupportTicketWhereInput = {
    ...(filters.status ? { status: filters.status } : { status: { in: ['OPEN', 'IN_PROGRESS'] } }),
    ...(filters.priority ? { priority: filters.priority } : {}),
    ...(filters.category ? { category: filters.category } : {}),
    ...(filters.assigned === 'me'
      ? { assignedToId: staffId }
      : filters.assigned === 'unassigned'
        ? { assignedToId: null }
        : filters.assigned
          ? { assignedToId: filters.assigned }
          : {}),
    ...(filters.q ? { subject: { contains: filters.q } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.supportTicket.findMany({
      where,
      select: {
        id: true,
        category: true,
        subject: true,
        status: true,
        priority: true,
        firstResponseAt: true,
        lastActivityAt: true,
        createdAt: true,
        user: { select: { id: true, fullName: true } },
        assignedTo: { select: { id: true, fullName: true } },
        _count: { select: { messages: true } },
      },
      // MySQL sorts an ENUM by declaration order (LOW..URGENT): desc puts URGENT first.
      // Within a priority, the longest-waiting ticket comes first.
      orderBy: [{ priority: 'desc' }, { lastActivityAt: 'asc' }],
      ...toSkipTake(page),
    }),
    prisma.supportTicket.count({ where }),
  ]);
  return paginated(rows, total, page);
}

export async function getTicket(id: string) {
  const ticket = await prisma.supportTicket.findUnique({
    where: { id },
    select: {
      ...ticketSelect,
      // Contact details to reach the requester. No health data.
      user: { select: { id: true, fullName: true, email: true, phone: true, status: true, roles: { select: { role: true } } } },
      assignedTo: { select: { id: true, fullName: true } },
      // Operational facts only: never the visit reason or notes.
      appointment: {
        select: {
          id: true,
          type: true,
          status: true,
          startsAt: true,
          feeAmount: true,
          currency: true,
          cancelledAt: true,
          cancelledById: true,
          doctor: { select: { id: true, user: { select: { fullName: true } } } },
          patient: { select: { id: true, user: { select: { fullName: true } } } },
        },
      },
      messages: {
        select: { id: true, fromStaff: true, internal: true, body: true, createdAt: true, author: { select: { id: true, fullName: true } } },
        orderBy: { createdAt: 'asc' },
      },
    },
  });
  if (!ticket) throw AppError.notFound('Ticket');
  return { ...ticket, user: { ...ticket.user, roles: ticket.user.roles.map((r) => r.role) } };
}

export async function replyAsStaff(staffId: string, id: string, body: string, internal: boolean) {
  const ticket = await prisma.supportTicket.findUnique({ where: { id }, select: { userId: true, status: true, firstResponseAt: true } });
  if (!ticket) throw AppError.notFound('Ticket');
  if (ticket.status === 'CLOSED' && !internal) throw AppError.conflict('This ticket is closed', 'TICKET_CLOSED');

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.supportTicketMessage.create({ data: { ticketId: id, authorId: staffId, body, fromStaff: true, internal } });
    if (!internal) {
      await tx.supportTicket.update({
        where: { id },
        data: {
          lastActivityAt: now,
          firstResponseAt: ticket.firstResponseAt ?? now,
          ...(ticket.status === 'OPEN' ? { status: 'IN_PROGRESS' } : {}),
        },
      });
      await notify(tx, ticket.userId, 'SUPPORT_REPLY', 'Support replied', 'There is a new reply to your support ticket.', { ticketId: id });
    }
  });
  return getTicket(id);
}

export async function updateTicket(staffId: string, id: string, input: UpdateInput, ip?: string) {
  const ticket = await prisma.supportTicket.findUnique({ where: { id }, select: { userId: true, status: true, priority: true, assignedToId: true } });
  if (!ticket) throw AppError.notFound('Ticket');
  if (input.assignedToId && !(await isStaff(input.assignedToId))) {
    throw AppError.badRequest('Tickets can only be assigned to support staff or admins');
  }

  const now = new Date();
  const data: Prisma.SupportTicketUpdateInput = { lastActivityAt: now };
  if (input.priority) data.priority = input.priority;
  if (input.assignedToId !== undefined) {
    data.assignedTo = input.assignedToId ? { connect: { id: input.assignedToId } } : { disconnect: true };
  }
  if (input.status && input.status !== ticket.status) {
    data.status = input.status;
    data.resolvedAt = input.status === 'RESOLVED' ? now : input.status === 'CLOSED' ? undefined : null;
    data.closedAt = input.status === 'CLOSED' ? now : null;
  }

  await prisma.$transaction(async (tx) => {
    await tx.supportTicket.update({ where: { id }, data });
    await recordAudit(
      {
        actorId: staffId,
        action: 'SUPPORT_TICKET_UPDATED',
        resourceType: 'SupportTicket',
        resourceId: id,
        ip,
        metadata: {
          from: { status: ticket.status, priority: ticket.priority, assignedToId: ticket.assignedToId },
          to: { status: input.status ?? null, priority: input.priority ?? null, assignedToId: input.assignedToId ?? null },
        },
      },
      tx,
    );
    if (input.status === 'RESOLVED' && ticket.status !== 'RESOLVED') {
      await notify(tx, ticket.userId, 'SUPPORT_RESOLVED', 'Ticket resolved', 'Your support ticket was marked as resolved. Reply if you still need help.', { ticketId: id });
    }
  });
  return getTicket(id);
}
