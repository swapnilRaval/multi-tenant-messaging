export type MessageStatus = 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';

export const MESSAGE_STATUSES: MessageStatus[] = ['QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED'];

const STATUS_RANKS: Record<Exclude<MessageStatus, 'FAILED'>, number> = {
  QUEUED: 0,
  SENT: 1,
  DELIVERED: 2,
  READ: 3,
};

export interface TransitionResult {
  valid: boolean;
  isNoOp: boolean;
  reason?: string;
}

export function validateStatusTransition(
  currentStatus: MessageStatus,
  targetStatus: MessageStatus
): TransitionResult {
  if (currentStatus === targetStatus) {
    return {
      valid: true,
      isNoOp: true,
      reason: `Message is already in status '${currentStatus}'`,
    };
  }

  if (currentStatus === 'FAILED') {
    return {
      valid: false,
      isNoOp: false,
      reason: `Cannot transition from terminal state 'FAILED' to '${targetStatus}'`,
    };
  }

  if (targetStatus === 'FAILED') {
    return {
      valid: true,
      isNoOp: false,
    };
  }

  const currentRank = STATUS_RANKS[currentStatus as Exclude<MessageStatus, 'FAILED'>];
  const targetRank = STATUS_RANKS[targetStatus as Exclude<MessageStatus, 'FAILED'>];

  if (targetRank < currentRank) {
    return {
      valid: false,
      isNoOp: false,
      reason: `Invalid backwards status transition from '${currentStatus}' to '${targetStatus}'`,
    };
  }

  return {
    valid: true,
    isNoOp: false,
  };
}
