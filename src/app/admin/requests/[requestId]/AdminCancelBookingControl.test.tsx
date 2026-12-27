import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

import AdminCancelBookingControl from './AdminCancelBookingControl';

const BOOKING_ID = '06a1d183-102b-468e-8bc2-f05d2580a0e9';

describe('AdminCancelBookingControl', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    refresh.mockClear();
  });

  it('confirms the exact booking and posts cancellation to the repaired status endpoint', async () => {
    const confirm = vi.fn(() => true);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('confirm', confirm);
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminCancelBookingControl requestId={BOOKING_ID} status="submitted" />);
    expect(screen.getByText((_, element) => element?.textContent === `Booking ${BOOKING_ID}`)).toBeInTheDocument();
    expect(screen.getByText((_, element) => element?.textContent === 'Current status: Submitted')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel booking' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining(`${BOOKING_ID}? Current status: Submitted`));
    expect(fetchMock).toHaveBeenCalledWith('/api/admin/guests/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: BOOKING_ID, status: 'cancelled', note: 'Cancelled by admin.' }),
    });
    expect(await screen.findByText((_, element) => element?.textContent === 'Current status: Cancelled')).toBeInTheDocument();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('does not call the endpoint when the confirmation is cancelled', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('confirm', vi.fn(() => false));
    vi.stubGlobal('fetch', fetchMock);
    render(<AdminCancelBookingControl requestId={BOOKING_ID} status="submitted" />);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel booking' }));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Cancel booking' })).toBeEnabled();
  });

  it('prevents duplicate requests while a cancellation is in flight', async () => {
    let resolveResponse!: (response: Response) => void;
    const fetchMock = vi.fn(
      () => new Promise<Response>((resolve) => { resolveResponse = resolve; }),
    );
    vi.stubGlobal('confirm', vi.fn(() => true));
    vi.stubGlobal('fetch', fetchMock);
    render(<AdminCancelBookingControl requestId={BOOKING_ID} status="submitted" />);

    const button = screen.getByRole('button', { name: 'Cancel booking' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Cancelling…' })).toBeDisabled();

    resolveResponse(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });

  it('shows endpoint errors and leaves cancellation retryable', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: 'Request status changed; refresh and retry' }), { status: 409 }));
    vi.stubGlobal('confirm', vi.fn(() => true));
    vi.stubGlobal('fetch', fetchMock);
    render(<AdminCancelBookingControl requestId={BOOKING_ID} status="submitted" />);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel booking' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Request status changed; refresh and retry');
    expect(screen.getByRole('button', { name: 'Cancel booking' })).toBeEnabled();
  });

  it('shows no action for an already cancelled booking', () => {
    render(<AdminCancelBookingControl requestId={BOOKING_ID} status="cancelled" />);

    expect(screen.getByText('This booking is already cancelled.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel booking' })).not.toBeInTheDocument();
  });
});
