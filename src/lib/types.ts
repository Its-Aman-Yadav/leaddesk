import type { ObjectId } from 'mongodb';
import type { BudgetOption, LeadStatus } from './constants';

export interface StatusHistoryEntry {
  status: LeadStatus;
  changedAt: Date;
  note?: string;
}

export interface LeadDocument {
  _id: ObjectId;
  name: string;
  email: string;
  phone: string;
  company: string;
  budget: BudgetOption;
  message: string;
  status: LeadStatus;
  statusHistory: StatusHistoryEntry[];
  submissionCount: number;
  createdAt: Date;
  updatedAt: Date;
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
  _id: ObjectId;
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
  createdAt: Date;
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
  _id: ObjectId;
  job: 'daily-summary';
  targetDate: string;
  totalLeads: number;
  failedWebhooks: number;
  ranAt: Date;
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
