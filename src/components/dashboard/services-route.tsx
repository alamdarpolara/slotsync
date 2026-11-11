import Link from "next/link";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DASHBOARD_SETTINGS_PATH } from "@/lib/links";
import {
  readOwnerCatalogue,
  type OwnerServicesOptions,
} from "@/services/services";
