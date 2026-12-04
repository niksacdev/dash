import {z} from "zod";

// This is everything the request writer may learn about each available distraction.
export const offeredNoise=z.array(z.strictObject({
  id:z.string().regex(/^N[1-3]$/),
  category:z.enum(["neighboring record","form entry"]),
})).min(1).max(3);
