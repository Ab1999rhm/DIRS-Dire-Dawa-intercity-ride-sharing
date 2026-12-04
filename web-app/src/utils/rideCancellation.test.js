import { getRideCancellationRequest } from './rideCancellation';

describe('getRideCancellationRequest', () => {
  test('cancels a pending ride request using its request endpoint', () => {
    expect(getRideCancellationRequest({ _id: 'request-id', status: 'pending' })).toEqual({
      url: '/rides/request-id/cancel',
      data: { cancellationReason: 'Cancelled by passenger' }
    });
  });

  test('cancels an accepted trip using its trip endpoint', () => {
    expect(getRideCancellationRequest({
      _id: 'trip-id',
      rideRequestId: 'request-id',
      status: 'pending'
    })).toEqual({
      url: '/rides/trip/trip-id/cancel',
      data: { reason: 'Cancelled by passenger', cancelledBy: 'passenger' }
    });
  });

  test('recognizes a restored active trip without a ride request ID', () => {
    expect(getRideCancellationRequest({ _id: 'trip-id', status: 'driver_arriving' }).url)
      .toBe('/rides/trip/trip-id/cancel');
  });
});
