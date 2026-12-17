/**
 * Delivery channel abstraction. In-app is built in; Email / Slack / Microsoft Teams / Webhook
 * providers implement the same interface and are registered in NotificationsModule.
 */
export interface NotificationMessage {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
}

export interface NotificationProvider {
  readonly channel: string;
  send(msg: NotificationMessage): Promise<void>;
}

export const NOTIFICATION_PROVIDERS = Symbol('NOTIFICATION_PROVIDERS');

export type NotificationType =
  | 'executionCompleted'
  | 'executionFailed'
  | 'scheduleFailed'
  | 'workerOffline'
  | 'executionTimeout'
  | 'testFileUpdated'
  | 'aiGenerated';

export const DEFAULT_PREFS: Record<NotificationType, boolean> = {
  executionCompleted: true,
  executionFailed: true,
  scheduleFailed: true,
  workerOffline: true,
  executionTimeout: true,
  testFileUpdated: true,
  aiGenerated: true,
};
