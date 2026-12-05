import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ReceiptModal from './ReceiptModal';

const receipt = {
  transaction: { transaction_number: 'TXN-20261205-0001' },
  branch: { id: 1, name: 'Main' },
  cashier: { username: 'cashier' },
  customerName: 'Ana Lim',
  timestamp: '2026-12-05T00:00:00Z',
  subtotal: 150,
  items: [
    { item_type: 'VSS', description: 'Spa service', price: 100, quantity: 1 },
    { item_type: 'BB', description: 'Retail product', price: 50, quantity: 1 },
  ],
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('receipt printing', () => {
  it('marks the final visible sheet so multi-business printing has no trailing page break', () => {
    render(React.createElement(ReceiptModal, { receipt, onClose: vi.fn() }));
    const sheets = document.querySelectorAll('.receipt-sheet');

    expect(sheets).toHaveLength(2);
    expect(sheets[0]).not.toHaveClass('receipt-sheet-last');
    expect(sheets[1]).toHaveClass('receipt-sheet-last');
  });

  it('moves the final-sheet marker when printing one business only', async () => {
    vi.useFakeTimers();
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    render(React.createElement(ReceiptModal, { receipt, onClose: vi.fn() }));

    fireEvent.click(screen.getByRole('button', { name: 'Print Services (VSS) only' }));
    const sheets = document.querySelectorAll('.receipt-sheet');
    expect(sheets[0]).toHaveClass('receipt-sheet-last');
    expect(sheets[1]).not.toHaveClass('receipt-sheet-last');

    await act(async () => {
      vi.advanceTimersByTime(60);
    });
    expect(print).toHaveBeenCalledOnce();
  });
});
