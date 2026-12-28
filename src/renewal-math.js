import { isValidYmd, rollForwardRenewalDate } from '../public/js/renewal-math.js';

export * from '../public/js/renewal-math.js';

/**
 * Automatically advance active auto_renew servers whose due date has already passed (< todayYmd).
 * When `preloadedServers` is provided, skips querying db.listServers and mutates matched entries in-place.
 */
export async function rollForwardAutoRenewServers(db, todayYmd, preloadedServers = null) {
  if (!db || typeof db.updateServer !== 'function') {
    return [];
  }
  if (!isValidYmd(todayYmd)) return [];

  const servers = Array.isArray(preloadedServers)
    ? preloadedServers
    : typeof db.listServers === 'function'
      ? await db.listServers({ status: 'active' })
      : [];

  const pending = [];
  for (const srv of servers) {
    if (!srv || srv.status !== 'active' || !srv.auto_renew) continue;
    if (!isValidYmd(srv.next_renewal_date) || srv.next_renewal_date >= todayYmd) continue;

    const nextDate = rollForwardRenewalDate(
      srv.next_renewal_date,
      srv.billing_cycle,
      srv.custom_interval,
      todayYmd
    );
    if (nextDate && nextDate > srv.next_renewal_date) {
      pending.push({
        srv,
        id: srv.id,
        previousDate: srv.next_renewal_date,
        nextDate,
      });
    }
  }

  if (pending.length === 0) {
    return [];
  }

  if (typeof db.batchUpdateServerRenewalDates === 'function') {
    await db.batchUpdateServerRenewalDates(
      pending.map((item) => ({ id: item.id, nextDate: item.nextDate }))
    );
    return pending.map((item) => {
      item.srv.next_renewal_date = item.nextDate;
      return {
        id: item.id,
        previousDate: item.previousDate,
        nextDate: item.nextDate,
      };
    });
  }

  const advanced = [];
  for (const item of pending) {
    const updated = await db.updateServer(item.id, { next_renewal_date: item.nextDate });
    const finalDate = updated?.next_renewal_date || item.nextDate;
    item.srv.next_renewal_date = finalDate;
    advanced.push({
      id: item.id,
      previousDate: item.previousDate,
      nextDate: finalDate,
    });
  }

  return advanced;
}
