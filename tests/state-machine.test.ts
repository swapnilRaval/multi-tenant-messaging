import { describe, it, expect } from 'vitest';
import { validateStatusTransition } from '../src/types/state-machine.js';

describe('Status Transition State Machine Unit Tests', () => {
  it('allows valid forward lifecycle transitions: QUEUED -> SENT -> DELIVERED -> READ', () => {
    expect(validateStatusTransition('QUEUED', 'SENT').valid).toBe(true);
    expect(validateStatusTransition('SENT', 'DELIVERED').valid).toBe(true);
    expect(validateStatusTransition('DELIVERED', 'READ').valid).toBe(true);
  });

  it('allows skipping ahead forward in lifecycle (e.g. QUEUED directly to DELIVERED or READ)', () => {
    expect(validateStatusTransition('QUEUED', 'DELIVERED').valid).toBe(true);
    expect(validateStatusTransition('QUEUED', 'READ').valid).toBe(true);
    expect(validateStatusTransition('SENT', 'READ').valid).toBe(true);
  });

  it('allows transition to FAILED from any non-terminal state', () => {
    expect(validateStatusTransition('QUEUED', 'FAILED').valid).toBe(true);
    expect(validateStatusTransition('SENT', 'FAILED').valid).toBe(true);
    expect(validateStatusTransition('DELIVERED', 'FAILED').valid).toBe(true);
    expect(validateStatusTransition('READ', 'FAILED').valid).toBe(true);
  });

  it('rejects backwards transitions', () => {
    const readToSent = validateStatusTransition('READ', 'SENT');
    expect(readToSent.valid).toBe(false);
    expect(readToSent.reason).toContain("Invalid backwards status transition from 'READ' to 'SENT'");

    const deliveredToSent = validateStatusTransition('DELIVERED', 'SENT');
    expect(deliveredToSent.valid).toBe(false);

    const readToDelivered = validateStatusTransition('READ', 'DELIVERED');
    expect(readToDelivered.valid).toBe(false);
  });

  it('rejects any transition out of terminal state FAILED', () => {
    expect(validateStatusTransition('FAILED', 'SENT').valid).toBe(false);
    expect(validateStatusTransition('FAILED', 'DELIVERED').valid).toBe(false);
    expect(validateStatusTransition('FAILED', 'READ').valid).toBe(false);
    expect(validateStatusTransition('FAILED', 'QUEUED').valid).toBe(false);
  });

  it('treats identical status transition as a safe no-op', () => {
    const res = validateStatusTransition('SENT', 'SENT');
    expect(res.valid).toBe(true);
    expect(res.isNoOp).toBe(true);
  });
});
