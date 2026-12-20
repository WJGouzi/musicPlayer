// Newer v6 payloads group formats under a common catalogue hash. The parent
// often describes a 128k preview. Each tier has its own independent tracker.
export function selectPrivTier(body: Record<string, any>, hash: string, quality: string) {
  const parent = Array.isArray(body?.data) ? body.data[0] : body?.data;
  if (!Array.isArray(parent?.relate_goods) || parent.url || body.url) return body;
  const tier = parent.relate_goods.find((row: Record<string, any>) =>
    row?.quality === quality && hash && String(row.hash).toLowerCase() === hash.toLowerCase());
  const info = tier?.info;
  const addresses = info?.tracker_url;
  const full = Number(body.status) === 1 && Number(parent._errno || 0) === 0 &&
    Number(tier?.status) === 1 && Number(tier.fail_process) === 0 && Number(info?.tracker_status) === 1 &&
    info?.tracker_type === 'full' && Array.isArray(addresses);
  // Multiple addresses at this level are CDN mirrors, not quality slots.
  const url = full ? addresses.find((s: unknown) => typeof s === 'string' && /^https?:\/\//i.test(s)) : '';
  return { ...body, data: [{ ...tier, url: url ? [url] : [],
    is_buy: parent.is_buy || tier?.is_buy, is_purchased: parent.is_purchased || tier?.is_purchased,
    _errno: parent._errno || tier?._errno || 0,
  }] };
}
