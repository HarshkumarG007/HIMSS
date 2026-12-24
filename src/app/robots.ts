import type { MetadataRoute } from "next";

/**
 * Search-engine crawl hygiene ONLY — NOT access control.
 * A publicly reachable web application remains publicly accessible even when
 * crawlers are asked not to index it.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      disallow: "/",
    },
  };
}
