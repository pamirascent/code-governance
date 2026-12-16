import { useState } from "react";
export function useCounter(enabled: boolean) {
  if (enabled) useState(0);
}
