"use client";

import { Clock, Globe2, Loader2, Sparkles } from "lucide-react";
import {
  createContext,
  useContext,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useFormStatus } from "react-dom";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ClockFormat } from "@/config/booking";
