import { Queue } from "bullmq";
import { AILOCATIONRISK_QUEUE_NAME, connection } from "./queue-config.js";
export const aiLocationRiskQueue = new Queue(AILOCATIONRISK_QUEUE_NAME, {
    connection,
});
