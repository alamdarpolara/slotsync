import {
  Activity,
  BellRing,
  CalendarClock,
  CreditCard,
  PauseCircle,
  PlayCircle,
  ShieldCheck,
} from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { readOwnerSettings } from "@/services/settings";

import {
  BusinessSettingsForm,
  MaintenanceSweepsForm,
  type RunMaintenanceSweepsAction,
  type UpdateBusinessSettingsAction,
} from "./settings-controls";
