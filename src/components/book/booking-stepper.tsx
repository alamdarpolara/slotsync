import { Check } from "lucide-react";

import { cn } from "@/lib/utils";

const STEPS = [
  { number: 1, label: "Choose time" },
  { number: 2, label: "Hold & pay" },
  { number: 3, label: "Confirmation" },
] as const;

