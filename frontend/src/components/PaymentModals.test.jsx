import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { QrPaymentModal } from './PaymentModals';

const renderQrModal = (qrImage) => render(
  <QrPaymentModal
    isOpen
    method={{ id: 1, name: 'GCash', qr_image: qrImage }}
    amount={5500}
    onClose={vi.fn()}
    onConfirm={vi.fn()}
    isDarkMode={false}
  />,
);

describe('QR payment confirmation', () => {
  it('does not confirm payment when no merchant QR is configured', () => {
    renderQrModal(null);
    fireEvent.change(screen.getByPlaceholderText('e.g. 1234 567 890123'), {
      target: { value: '12345678' },
    });

    expect(screen.getByRole('button', { name: /Payment received/ })).toBeDisabled();
  });

  it('allows confirmation when a merchant QR and reference are present', () => {
    renderQrModal('/media/payment_qr/gcash.png');
    fireEvent.change(screen.getByPlaceholderText('e.g. 1234 567 890123'), {
      target: { value: '12345678' },
    });

    expect(screen.getByRole('button', { name: /Payment received/ })).toBeEnabled();
  });
});
