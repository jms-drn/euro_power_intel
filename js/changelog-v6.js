// Version history from v6 (Germany). Adds the newest entries in front of the
// v5 history (changelog-v5.js, which itself takes in the older entries), so
// What's new lists every version, newest first. VERSION is the site version.
// Code note: no asterisks here (chat formatting strips them when pasted).
import { CHANGELOG as OLDER } from "./changelog-v5.js";

export const VERSION = "6.0";
export const CHANGELOG = [
  {
    version: "6.0",
    date: "7 Dec 2026",
    title: "Germany: demand and prices",
    sections: [
      {
        heading: "New: Germany",
        items: [
          "Germany is live on the home page, with Demand and Prices pages. Demand and generation come from the Bundesnetzagentur's SMARD platform, hourly since 2015; prices from the ENTSO-E Transparency Platform.",
          "Demand: Today, Explorer and By TSO area. Hourly grid load and residual load (demand minus wind and solar), including the control areas of the four transmission system operators: 50Hertz, Amprion, TenneT and TransnetBW.",
          "Prices: Short term, Explorer, Spreads, Spread drift, Mix & Price, Negative Prices, Capture Prices and Residual Demand.",
          "Spreads to France, the Netherlands, Austria, the Czech Republic, Poland, west Denmark (DK1) and Switzerland, with the share of hours the prices converged. Polish prices start in 2018 and Austrian prices in Oct 2018, when Austria left Germany's price zone."
        ]
      },
      {
        heading: "New: Spread drift",
        items: [
          "How far Germany's spread to each neighbour has moved over any period against the previous period, the same dates last year or the 5-year average, in a table with a small daily line for each neighbour and the change in converged hours.",
          "A 7- or 30-day rolling spread since 2015 and a weekly heat strip for the past 52 weeks, red where Germany was dearer and blue where it was cheaper."
        ]
      },
      {
        heading: "Across the site",
        items: [
          "The bell flags large moves in Germany's day-ahead spreads: day-on-day changes of €20/MWh or more, and the 7-day average moving €15/MWh or more from the 30-day average. Alert settings in the bell let you set your own thresholds and switch neighbours off.",
          "Every explorer can download hourly or 15-minute CSV files for the whole period chosen, in one file, even when the chart shows daily values.",
          "Spain: basin alerts in the bell now open the Hydro Overview tab."
        ]
      }
    ]
  },
  ...OLDER
];
