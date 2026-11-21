export type BotFill = {
  symbol: string;
  side: "buy" | "sell";
  quantity: number;
  price: number;
  feesUsd: number;
  /** Ordering key (fill/close time). */
  at: number;
};

export type BookPosition = { symbol: string; quantity: number; avgCost: number; costUsd: number };

export type OpenBuy = { symbol: string; remainingQuantity: number; limitPrice: number };

export type BotBook = {
  positions: BookPosition[];
  realizedPnlUsd: number;
  feesUsd: number;
  /** Cost basis of bot positions + cash reserved by open bot buy orders. */
  deployedCapitalUsd: number;
  unrealizedPnlUsd: number;
  pnlUsd: number;
  /** Bot quantity the broker no longer shows (e.g. the user sold manually). */
  reconciledAway: { symbol: string; quantity: number }[];
};

/**
 * The bot's own book from its fills (average-cost method), capped by what the broker actually holds,
 * so positions the user bought by hand never count against the bot's budget and manual sales shrink it.
 */
export function computeBotBook(input: {
  fills: BotFill[];
  brokerPositions: { symbol: string; quantity: number; lastPrice?: number }[];
  openBuys: OpenBuy[];
  /** Latest price per symbol for unrealized PnL; falls back to broker lastPrice, then avg cost. */
  prices?: Record<string, number>;
}): BotBook {
  const lots = new Map<string, { qty: number; cost: number }>();
  let realized = 0;
  let fees = 0;
  for (const f of [...input.fills].sort((a, b) => a.at - b.at)) {
    const lot = lots.get(f.symbol) ?? { qty: 0, cost: 0 };
    fees += f.feesUsd;
    if (f.side === "buy") {
      lot.qty += f.quantity;
      lot.cost += f.quantity * f.price + f.feesUsd;
    } else {
      const qty = Math.min(f.quantity, lot.qty);
      const avg = lot.qty > 0 ? lot.cost / lot.qty : 0;
      realized += qty * (f.price - avg) - f.feesUsd;
      lot.cost -= qty * avg;
      lot.qty -= qty;
    }
    lots.set(f.symbol, lot);
  }

  const brokerQty = new Map(input.brokerPositions.map((p) => [p.symbol, p]));
  const positions: BookPosition[] = [];
  const reconciledAway: { symbol: string; quantity: number }[] = [];
  let unrealized = 0;
  for (const [symbol, lot] of lots) {
    if (lot.qty <= 1e-9) continue;
    const held = brokerQty.get(symbol)?.quantity ?? 0;
    let qty = lot.qty;
    let cost = lot.cost;
    if (held + 1e-9 < qty) {
      reconciledAway.push({ symbol, quantity: qty - held });
      cost = qty > 0 ? (cost * held) / qty : 0;
      qty = held;
    }
    if (qty <= 1e-9) continue;
    const avgCost = cost / qty;
    const px = input.prices?.[symbol] ?? brokerQty.get(symbol)?.lastPrice ?? avgCost;
    unrealized += qty * (px - avgCost);
    positions.push({ symbol, quantity: qty, avgCost, costUsd: cost });
  }

  const reserved = input.openBuys.reduce((a, o) => a + o.remainingQuantity * o.limitPrice, 0);
  const deployed = positions.reduce((a, p) => a + p.costUsd, 0) + reserved;
  return {
    positions,
    realizedPnlUsd: realized,
    feesUsd: fees,
    deployedCapitalUsd: deployed,
    unrealizedPnlUsd: unrealized,
    pnlUsd: realized + unrealized,
    reconciledAway,
  };
}
