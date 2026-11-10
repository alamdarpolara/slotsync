"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { WORLDWIDE_DEFAULT_CURRENCY } from "@/config/booking";
import { formatDuration } from "@/lib/format";
import type {
  DeletedService,
  OwnerServiceRow,
  ServiceRow,
} from "@/services/services";
