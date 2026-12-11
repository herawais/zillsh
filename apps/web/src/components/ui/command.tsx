"use client"

// Zillsh (M15): shadcn's command component, adapted to the compact kit instead of
// added with the CLI, which would overwrite our button, input and dialog. cmdk
// gives the combobox and listbox (the active option is the input's
// aria-activedescendant), arrow keys, Home, End and Enter.

import * as React from "react"
import { Command as CommandPrimitive } from "cmdk"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { SearchIcon } from "lucide-react"
import { cn } from "@/lib/utils"

import { Dialog, DialogOverlay, DialogPortal } from "@/components/ui/dialog"

/**
 * cmdk's root. It also keeps the input's aria-activedescendant on the active
 * option: cmdk 1.1.1 leaves it out when it picks the first option by itself (on
 * opening, and as you type), so a screen reader would not hear it until an arrow
 * key moved.
 */
function Command({
  className,
  ...props
}: Omit<React.ComponentProps<typeof CommandPrimitive>, "ref">) {
  const root = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const element = root.current
    if (!element) return
    const sync = () => {
      const input = element.querySelector("[cmdk-input]")
      const active = element.querySelector('[cmdk-item][aria-selected="true"]')
      if (!input) return
      if (active?.id) input.setAttribute("aria-activedescendant", active.id)
      else input.removeAttribute("aria-activedescendant")
    }
    const observer = new MutationObserver(sync)
    observer.observe(element, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-selected"],
    })
    sync()
    return () => observer.disconnect()
  }, [])
  return (
    <CommandPrimitive
      ref={root}
      data-slot="command"
      className={cn(
        // A flex child that may shrink: in the dialog, whose height is capped, its list scrolls.
        "flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-popover text-popover-foreground",
        className
      )}
      {...props}
    />
  )
}

/**
 * A 640px dialog anchored 20% from the top, with an 8px corner and the one soft
 * shadow. It only fades, quickly, and not at all with reduced motion.
 */
function CommandDialog({
  title,
  children,
  className,
  finalFocus,
  ...props
}: Omit<React.ComponentProps<typeof Dialog>, "children"> & {
  /** Its accessible name; not shown. */
  title: string
  className?: string
  finalFocus?: DialogPrimitive.Popup.Props["finalFocus"]
  children: React.ReactNode
}) {
  return (
    <Dialog {...props}>
      <DialogPortal>
        <DialogOverlay className="motion-reduce:animate-none!" />
        <DialogPrimitive.Popup
          data-slot="command-dialog"
          data-command-menu=""
          aria-label={title}
          finalFocus={finalFocus}
          className={cn(
            "fixed top-[20%] left-1/2 z-50 flex max-h-[min(480px,70svh)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 flex-col overflow-hidden rounded-xl border bg-popover text-sm text-popover-foreground shadow-popover outline-none sm:max-w-[640px]",
            "duration-100 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none!",
            className
          )}
        >
          {children}
        </DialogPrimitive.Popup>
      </DialogPortal>
    </Dialog>
  )
}

function CommandInput({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Input>) {
  return (
    <div
      data-slot="command-input-wrapper"
      className="flex h-11 shrink-0 items-center gap-2 border-b px-3"
    >
      <SearchIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <CommandPrimitive.Input
        data-slot="command-input"
        className={cn(
          "h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint disabled:cursor-not-allowed disabled:opacity-50",
          className
        )}
        {...props}
      />
    </div>
  )
}

function CommandList({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.List>) {
  return (
    <CommandPrimitive.List
      data-slot="command-list"
      className={cn(
        "min-h-0 flex-1 scroll-py-1 overflow-x-hidden overflow-y-auto overscroll-contain p-1 outline-none",
        className
      )}
      {...props}
    />
  )
}

function CommandEmpty({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Empty>) {
  return (
    <CommandPrimitive.Empty
      data-slot="command-empty"
      className={cn("py-6 text-center text-muted-foreground", className)}
      {...props}
    />
  )
}

/** A group of results under its heading: Small, Ink 2, sentence case. */
function CommandGroup({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Group>) {
  return (
    <CommandPrimitive.Group
      data-slot="command-group"
      className={cn(
        "text-foreground not-first:mt-1 **:[[cmdk-group-heading]]:flex **:[[cmdk-group-heading]]:h-7 **:[[cmdk-group-heading]]:items-center **:[[cmdk-group-heading]]:px-2 **:[[cmdk-group-heading]]:text-xs **:[[cmdk-group-heading]]:text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

/**
 * A 28px result: an icon, its words, and at its end a status glyph or a
 * shortcut hint. The active one has the Selected surface and an indigo marker.
 */
function CommandItem({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Item>) {
  return (
    <CommandPrimitive.Item
      data-slot="command-item"
      className={cn(
        "group/command-item relative flex h-7 cursor-default items-center gap-2 rounded-md px-2 outline-hidden select-none",
        "data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50",
        "data-selected:bg-selected data-selected:before:absolute data-selected:before:inset-y-1.5 data-selected:before:left-0 data-selected:before:w-0.5 data-selected:before:rounded-full data-selected:before:bg-primary",
        "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    />
  )
}

/** A key hint at a result's end, as Tag-size keys. */
function CommandShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="command-shortcut"
      className={cn("ml-auto flex shrink-0 items-center gap-1", className)}
      {...props}
    />
  )
}

export {
  Command,
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandShortcut,
}
