import type { Timestamp } from 'firebase-admin/firestore';
import type { BudgetOption, LeadStatus } from './constants';

export interface StatusHistoryEntry {
  status: LeadStatus;
  changedAt: Timestamp | Date | string;
  note?: string;
}

export interface LeadDocument {
  name: string;
  email: string;
  phone: string;
  company: string;
  budget: BudgetOption;
  message: string;
  status: LeadStatus;
  statusHistory: StatusHistoryEntry[];
  submissionCount: number;
  createdAt: Timestamp | Date;
  updatedAt: Timestamp | Date;
  lastIpHash: string;
}

export interface LeadDTO {
  id: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  budget: BudgetOption;
  message: string;
  status: LeadStatus;
  statusHistory: Array<{
    status: LeadStatus;
    changedAt: string;
    note?: string;
  }>;
  submissionCount: number;
  createdAt: string;
  updatedAt: string;
}

export type WebhookDeliveryStatus = 'delivered' | 'failed' | 'skipped';

export interface WebhookDeliveryDocument {
  deliveryId: string;
  leadId: string;
  leadName: string;
  leadEmail: string;
  event: 'lead.qualified';
  target: string;
  status: WebhookDeliveryStatus;
  attempts: number;
  lastHttpStatus: number | null;
  lastError: string | null;
  durationMs: number;
  createdAt: Timestamp | Date;
}

export interface WebhookDeliveryDTO {
  id: string;
  deliveryId: string;
  leadId: string;
  leadName: string;
  leadEmail: string;
  event: 'lead.qualified';
  target: string;
  status: WebhookDeliveryStatus;
  attempts: number;
  lastHttpStatus: number | null;
  lastError: string | null;
  durationMs: number;
  createdAt: string;
}

export interface CronRunDocument {
  job: 'daily-summary';
  targetDate: string;
  totalLeads: number;
  failedWebhooks: number;
  ranAt: Timestamp | Date;
}

export interface DailySummaryResponse {
  date: string;
  timezone: 'Asia/Kolkata';
  rangeStartUtc: string;
  rangeEndUtc: string;
  total: number;
  byStatus: Record<LeadStatus, number>;
  byBudget: Record<BudgetOption, number>;
  failedWebhooks: number;
  generatedAt: string;
}
