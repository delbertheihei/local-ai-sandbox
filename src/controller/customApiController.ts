import type { Request, Response } from "express";

const MARKETPLACE_PARTICIPATIONS = [
  {
    marketplace: {
      id: "ATVPDKIKX0DER",
      name: "Amazon.com",
      countryCode: "US",
      defaultCurrencyCode: "USD",
      defaultLanguageCode: "en_US",
      domainName: "www.amazon.com",
    },
    storeName: "Sandbox Seller",
    participation: {
      isParticipating: true,
      hasSuspendedListings: false,
    },
  },
  {
    marketplace: {
      id: "A2EUQ1WTGCTBG2",
      name: "Amazon.ca",
      countryCode: "CA",
      defaultCurrencyCode: "CAD",
      defaultLanguageCode: "en_CA",
      domainName: "www.amazon.ca",
    },
    storeName: "Sandbox Seller",
    participation: {
      isParticipating: true,
      hasSuspendedListings: false,
    },
  },
];

/** Custom mock endpoints that intentionally bypass the generated SP-API operation registry. */
export const getMarketplaceParticipations = (_request: Request, response: Response): void => {
  response.set("x-amzn-RateLimit-Limit", "0.016").status(200).json({ payload: MARKETPLACE_PARTICIPATIONS });
};
