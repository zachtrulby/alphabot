import { z } from "zod";

export const brokerEnvironmentSchema = z.enum(["sandbox", "live"]);
export type BrokerEnvironment = z.infer<typeof brokerEnvironmentSchema>;

/** Decrypted VenueConnection.encryptedPayload for venueKind "broker". */
export const brokerPayloadSchema = z.discriminatedUnion("broker", [
  z.object({
    broker: z.literal("alpaca"),
    environment: brokerEnvironmentSchema,
    keyId: z.string().min(4),
    secretKey: z.string().min(4),
    accountId: z.string().optional(),
  }),
  z.object({
    broker: z.literal("webull"),
    environment: brokerEnvironmentSchema,
    appKey: z.string().min(8),
    appSecret: z.string().min(8),
    accountId: z.string().optional(),
  }),
  z.object({
    broker: z.literal("mock"),
    environment: z.literal("sandbox"),
    settledCashUsd: z.number().positive().default(100),
    accountId: z.string().optional(),
  }),
]);
export type BrokerPayload = z.infer<typeof brokerPayloadSchema>;

export const marketDataVendors = ["alpaca", "tiingo", "finnhub", "mock"] as const;

/** Decrypted payload for venueKind "market_data" (free real-time feeds, section 9.1 of WEBULL_PLAN). */
export const marketDataPayloadSchema = z.discriminatedUnion("vendor", [
  z.object({ vendor: z.literal("alpaca"), keyId: z.string().min(4), secretKey: z.string().min(4) }),
  z.object({ vendor: z.literal("tiingo"), apiToken: z.string().min(4) }),
  z.object({ vendor: z.literal("finnhub"), apiToken: z.string().min(4) }),
  z.object({ vendor: z.literal("mock") }),
]);
export type MarketDataPayload = z.infer<typeof marketDataPayloadSchema>;
