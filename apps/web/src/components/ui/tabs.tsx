import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Tabs as TabsPrimitive } from "radix-ui";
import { CheckIcon } from "lucide-react";

import { cn } from "@/lib/utils";

function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      className={cn(
        "gap-2 group/tabs flex data-[orientation=horizontal]:flex-col",
        className,
      )}
      {...props}
    />
  );
}

// The segmented control. On Material (the phone layout off Apple devices) the
// two filled variants change shape:
//   • `default`: Material segmented buttons. One outline around the group, 44px
//     tall, and the chosen segment is tonal with a check in front of its label.
//   • `underline`: Material tabs. A 48px row on a hairline, the chosen label
//     green with a 3px bar under it. Everywhere else it is drawn exactly like
//     `default`, so a screen can ask for it without branching on the look.
// `line` is the older bare variant and is the same on every look.
const tabsListVariants = cva(
  "rounded-(--radius-control) mobile:rounded-[18px] p-[2px] group-data-[orientation=horizontal]/tabs:h-[30px] group-data-[orientation=horizontal]/tabs:mobile:h-9 data-[variant=line]:rounded-none group/tabs-list text-muted-foreground inline-flex w-fit items-center justify-center group-data-[orientation=vertical]/tabs:h-fit group-data-[orientation=vertical]/tabs:flex-col",
  {
    variants: {
      variant: {
        default:
          "bg-pressed material:overflow-hidden material:rounded-full material:border material:border-edge material:bg-transparent material:p-0 group-data-[orientation=horizontal]/tabs:material:h-11",
        underline:
          "bg-pressed material:w-full material:rounded-none material:border-b material:border-hairline material:bg-transparent material:p-0 group-data-[orientation=horizontal]/tabs:material:h-12",
        line: "gap-1 bg-transparent",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function TabsList({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List> &
  VariantProps<typeof tabsListVariants>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      className={cn(tabsListVariants({ variant }), className)}
      {...props}
    />
  );
}

function TabsTrigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      // data-slot="tabs-trigger"
      className={cn(
        "group/tabs-trigger chrome-text-sm gap-1.5 rounded-[6px] mobile:rounded-2xl border border-transparent px-2.5 py-0.5 font-medium [&_svg:not([class*='size-'])]:size-4 focus-visible:border-ring focus-visible:ring-ring focus-visible:outline-ring text-muted-foreground hover:text-foreground relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center whitespace-nowrap transition-all group-data-[orientation=vertical]/tabs:w-full group-data-[orientation=vertical]/tabs:justify-start focus-visible:ring-[3px] focus-visible:outline-1 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        "group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:data-active:bg-transparent dark:group-data-[variant=line]/tabs-list:data-active:border-transparent dark:group-data-[variant=line]/tabs-list:data-active:bg-transparent",
        // Phone segments keep the text colour and the chosen one is a 16% fill.
        "data-active:bg-foreground/15 mobile:data-active:bg-foreground/16 data-active:text-foreground mobile:text-foreground",
        "after:bg-foreground after:absolute after:opacity-0 after:transition-opacity group-data-[orientation=horizontal]/tabs:after:inset-x-0 group-data-[orientation=horizontal]/tabs:after:bottom-[-5px] group-data-[orientation=horizontal]/tabs:after:h-0.5 group-data-[orientation=vertical]/tabs:after:inset-y-0 group-data-[orientation=vertical]/tabs:after:-right-1 group-data-[orientation=vertical]/tabs:after:w-0.5 group-data-[variant=line]/tabs-list:data-active:after:opacity-100",
        // Material segmented buttons: square segments that fill the outline,
        // a rule between neighbours, and the chosen one tonal. The focus ring
        // is drawn inside, since the outline clips what is outside it.
        "material:ring-inset group-data-[variant=default]/tabs-list:material:h-full group-data-[variant=default]/tabs-list:material:rounded-none group-data-[variant=default]/tabs-list:material:border-0 group-data-[variant=default]/tabs-list:material:not-first:border-s group-data-[variant=default]/tabs-list:material:not-first:border-s-edge group-data-[variant=default]/tabs-list:material:data-active:bg-tonal group-data-[variant=default]/tabs-list:material:data-active:text-on-tonal",
        // Material tabs: no fill, the chosen label green over a 3px bar.
        "group-data-[variant=underline]/tabs-list:material:h-full group-data-[variant=underline]/tabs-list:material:rounded-none group-data-[variant=underline]/tabs-list:material:border-0 group-data-[variant=underline]/tabs-list:material:text-muted-foreground group-data-[variant=underline]/tabs-list:material:data-active:bg-transparent group-data-[variant=underline]/tabs-list:material:data-active:text-accent-text group-data-[variant=underline]/tabs-list:material:after:mx-auto group-data-[variant=underline]/tabs-list:material:after:bottom-0 group-data-[variant=underline]/tabs-list:material:after:h-[3px] group-data-[variant=underline]/tabs-list:material:after:w-14 group-data-[variant=underline]/tabs-list:material:after:rounded-t-[3px] group-data-[variant=underline]/tabs-list:material:after:bg-primary group-data-[variant=underline]/tabs-list:material:data-active:after:opacity-100",
        className
      )}
      {...props}
    >
      {/* Material segmented buttons mark the chosen segment with a check. */}
      <CheckIcon
        aria-hidden
        className="hidden size-[18px] group-data-[variant=default]/tabs-list:material:group-data-[state=active]/tabs-trigger:block"
      />
      {children}
    </TabsPrimitive.Trigger>
  );
}

function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("chrome-text flex-1 outline-none", className)}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants };
