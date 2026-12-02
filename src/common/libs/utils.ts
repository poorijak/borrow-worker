import { type TimeSlot } from '@prisma/client';

export const mergeLabBookings = <
  T extends { laboratoryId: string; bookingDate: Date; slot: TimeSlot },
>(
  bookings: T[],
) =>
  bookings.flatMap((booking, index) => {
    const other = bookings.find(
      (item) =>
        item.laboratoryId === booking.laboratoryId &&
        item.bookingDate.getTime() === booking.bookingDate.getTime() &&
        ((booking.slot === 'morning' && item.slot === 'afternoon') ||
          (booking.slot === 'afternoon' && item.slot === 'morning')),
    );

    if (!other) return [booking];
    if (bookings.indexOf(other) < index) return [];
    return [{ ...booking, slot: 'full_day' as const }];
  });
