import { createLogger } from "../shared/logger.js";

/** Logger chung của brain-core (R-BRAIN-CORE): mọi dòng log mang `scope: "brain-core"` + `part` để lọc trên trang Logs. */
export const brainLog = createLogger("brain-core");

export function brainLogger(part: string) {
  return brainLog.child({ part });
}
