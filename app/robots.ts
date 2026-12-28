import type { MetadataRoute } from "next";
import { SITE_ORIGIN } from "@/lib/seo";

export const dynamic = "force-static";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      // Account, wallet and transactional surfaces, plus legacy query-style
      // view routes: useful to people, not indexable content.
      disallow: [
        "/app/",
        "/wallet/",
        "/profile/",
        "/items/view/",
        "/collections/view/",
        "/studio/",
        "/launch/",
        "/mint/",
        "/sell/",
        "/claims/",
        "/watchlist/",
      ],
    },
    sitemap: SITE_ORIGIN + "/sitemap.xml",
  };
}
