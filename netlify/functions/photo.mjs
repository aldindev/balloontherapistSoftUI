// Serves photos uploaded from /admin/. Netlify Image CDN resizes them like the others.
import { photoStore, UPLOAD } from "../lib.mjs";

export default async (req) => {
  const path = new URL(req.url).pathname.slice(1);
  const data = UPLOAD.test(path) ? await photoStore().get(path.slice("photos/".length), { type: "stream" }) : null;
  if (!data) return new Response("Not found", { status: 404 });
  return new Response(data, {
    headers: {
      "Content-Type": "image/jpeg",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=86400",
      "Netlify-CDN-Cache-Control": "public, s-maxage=86400",
    },
  });
};

export const config = { path: "/photos/:file", method: ["GET", "HEAD"] };
