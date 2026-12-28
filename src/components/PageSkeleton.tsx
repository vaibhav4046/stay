import React from 'react';
import { PageHeading } from '@/components/PageHeading';

type Variant = 'today' | 'history' | 'reports' | 'settings' | 'treatment';

/** The same page titles the loaded pages use, so the person knows where they are while the device's data is read. */
const TITLE: Record<Exclude<Variant, 'today'>, string> = {
  history: 'History',
  reports: 'Report for your clinician',
  settings: 'Settings',
  treatment: 'Check-in',
};

const Loading = () => <p className="sr-only" role="status">Loading</p>;
const Bar = ({ className }: { className: string }) => <div className={`rounded bg-recessed ${className}`} aria-hidden="true" />;

export function PageSkeleton({ variant = 'today' }: { variant?: Variant }) {
  if (variant === 'history' || variant === 'treatment') {
    return (
      <div aria-busy="true">
        <Loading />
        <PageHeading className="mb-5">{TITLE[variant]}</PageHeading>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] animate-pulse" aria-hidden="true">
          <div className="card p-5 sm:p-6 space-y-4">
            <Bar className="h-4 w-48" />
            <div className="space-y-3 pt-4">
              <div className="h-16 w-full rounded-xl bg-recessed/60" />
              <div className="h-16 w-full rounded-xl bg-recessed/60" />
              <div className="h-16 w-full rounded-xl bg-recessed/60" />
            </div>
          </div>
          <div className="card p-5 sm:p-6 space-y-3">
            <Bar className="h-5 w-24" />
            <div className="h-24 w-full rounded-xl bg-recessed/60" />
          </div>
        </div>
      </div>
    );
  }

  if (variant === 'settings') {
    return (
      <div className="mx-auto max-w-3xl space-y-6" aria-busy="true">
        <Loading />
        <PageHeading>{TITLE.settings}</PageHeading>
        <div className="animate-pulse space-y-6" aria-hidden="true">
          <div className="card p-5 sm:p-6 space-y-4">
            <Bar className="h-5 w-32" />
            <div className="flex flex-wrap gap-2">
              <div className="h-10 w-24 rounded-full bg-recessed" />
              <div className="h-10 w-28 rounded-full bg-recessed" />
              <div className="h-10 w-32 rounded-full bg-recessed" />
            </div>
          </div>
          <div className="card p-5 sm:p-6 space-y-4">
            <Bar className="h-5 w-40" />
            <div className="h-12 w-full rounded-lg bg-recessed" />
          </div>
        </div>
      </div>
    );
  }

  if (variant === 'reports') {
    return (
      <div className="space-y-4" aria-busy="true">
        <Loading />
        <PageHeading className="mb-2">{TITLE.reports}</PageHeading>
        <div className="animate-pulse space-y-4" aria-hidden="true">
          <Bar className="h-4 w-full max-w-72" />
          <div className="card p-6 h-96 rounded-2xl bg-surface border border-line" />
        </div>
      </div>
    );
  }

  // default 'today' skeleton
  return (
    <div className="space-y-6" aria-busy="true">
      <Loading />
      <h1 className="sr-only">Stay</h1>
      <div className="animate-pulse space-y-6" aria-hidden="true">
        <div className="card p-6 sm:p-8 flex flex-col items-center justify-center min-h-[380px] gap-6">
          <div className="w-44 h-44 rounded-full bg-recessed/80 border border-line" />
          <div className="h-5 w-full max-w-64 rounded bg-recessed" />
          <div className="h-12 w-full max-w-lg rounded-xl bg-recessed/60 border border-line" />
        </div>
        <div className="card p-5 h-28 rounded-xl bg-surface border border-line" />
      </div>
    </div>
  );
}
