import type { TicketStatus } from '../../lib/api'

export const TICKET_TONE: Record<TicketStatus, 'warning' | 'info' | 'success'> = {
  new: 'warning',
  working: 'info',
  resolved: 'success',
}
export const TICKET_LABEL: Record<TicketStatus, string> = { new: 'New', working: 'Working on it', resolved: 'Resolved' }
