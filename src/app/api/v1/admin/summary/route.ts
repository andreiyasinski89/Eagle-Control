import { json, route } from "@/server/http/handler";
import { platformSummary } from "@/server/services/admin";

export const GET = route({}, async ({ userId }) => json(await platformSummary(userId ?? "")));
