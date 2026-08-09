import { NeuCard } from "@/components/ui/NeuCard";

export default function AboutPage() {
  return (
    <div className="page-enter mx-auto w-full max-w-3xl">
      <header className="mb-6 px-1 sm:mb-8">
        <p className="text-sm font-medium text-[var(--neu-accent)]">About</p>
        <h1 className="mt-1 font-display text-2xl font-semibold sm:text-4xl">
          Design MVP (no backend yet)
        </h1>
      </header>

      <NeuCard className="space-y-4 text-sm text-[var(--neu-muted)] sm:text-base">
        <p>
          Style reference: <strong className="text-[var(--neu-text)]">ui_1</strong> neumorphism
          (soft raised / inset controls, muted blue accent). Layout is responsive for
          phone (bottom nav), iPad, and laptop (left rail).
        </p>
        <p>
          Flow mock: create knowledge → library → workspace (upload, graph placeholder,
          chat shell, chunking, “maybe same”). Data is local for now.
        </p>
        <p>
          Approved stack: <strong className="text-[var(--neu-text)]">Next.js</strong> +{" "}
          <strong className="text-[var(--neu-text)]">FastAPI</strong>. Backend starts only
          after you approve this UI.
        </p>
      </NeuCard>
    </div>
  );
}
