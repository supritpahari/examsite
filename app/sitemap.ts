import type { MetadataRoute } from "next";

const BASE = "https://www.worldofphysics.in";

export default function sitemap(): MetadataRoute.Sitemap {
  const routes = [
    "",
    "/course",
    "/exam",
    "/cart",
    "/checkout",
    "/account",
    "/privacy-policy",
    "/terms-of-service",
    "/refund-policy",
  ];
  return routes.map((route) => ({
    url: `${BASE}${route}`,
    lastModified: new Date(),
    changeFrequency: route === "" ? "weekly" : "monthly",
    priority: route === "" ? 1 : 0.7,
  }));
}
