export type Balance = { asset: string; free: number; total: number };

export type VenuePort = {
  readonly id: string;
  getBalances(): Promise<Balance[]>;
};
