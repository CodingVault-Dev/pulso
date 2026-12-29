import type { ReactNode, ReactElement } from "react";
import type { PulsoClient, PulsoOptions } from "@vdymirlabs/pulso";
import type { ConfigApi, ConfigDefaults, ConfigOptions } from "@vdymirlabs/pulso/modules";
type Auto = boolean | Partial<Record<"network" | "opens" | "install" | "device" | "startup" | "screens", boolean>>;
type WithConfig = PulsoOptions & { autoTrack?: Auto; config?: ConfigOptions };
export function createExpoPulso(options: PulsoOptions & { autoTrack?: Auto }): PulsoClient;
export function createExpoPulso<C extends ConfigDefaults = ConfigDefaults>(
  options: PulsoOptions & { autoTrack?: Auto; config: ConfigOptions<C> },
): PulsoClient & ConfigApi<C>;
export function createExpoPulso(options: WithConfig): PulsoClient & Partial<ConfigApi>;
export function PulsoProvider(
  props: ({ client: PulsoClient } | { apiKey: string; endpoint: string; options?: WithConfig }) & {
    autoTrack?: Auto;
    children?: ReactNode;
  },
): ReactElement | null;
