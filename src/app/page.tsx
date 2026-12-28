import { SiteFooter, SiteHeader } from '@/components/SiteChrome';
import { Hero } from '@/components/landing/Hero';
import { SmoothScroll } from '@/components/landing/SmoothScroll';
import { ScrollFallback } from '@/components/landing/ScrollFallback';
import { MagneticLink } from '@/components/landing/MagneticLink';
import { ProofStrip } from '@/components/landing/ProofStrip';
import { FeatureBento } from '@/components/landing/FeatureBento';
import { NotFor, Promises } from '@/components/landing/Sections';
import './landing.css';
import './fold.css';
import './facets.css';
import './scroll.css';

export default function Home() {
  return (
    <>
      <SmoothScroll />
      <ScrollFallback />
      <div className="lp-progress" aria-hidden="true" />
      <SiteHeader anchors />
      <main>
        {/* The page is three sections: the start box, what Stay does, and what it does on a hard day. */}
        <div data-landing-section="1">
          <Hero />
          <ProofStrip />
        </div>

        <section id="how" data-landing-section="2" className="lp-section lp-wrap" aria-labelledby="bento-title">
          <FeatureBento />
        </section>

        <section id="trust" data-landing-section="3" className="lp-section lp-wrap" aria-labelledby="trust-title">
          <h2 id="trust-title" className="section-title max-w-[22ch]">What Stay does on a hard day</h2>
          <Promises />

          <div className="mt-16 max-w-3xl" data-testid="not-for-block">
            <h3 id="notfor" className="sub-title">Who Stay is not for</h3>
            <div className="mt-4">
              <NotFor />
            </div>
          </div>

          <div className="lp-cta-wrap mt-14">
            <div className="lp-cta lp-night">
              <div>
                <h2 className="font-display text-2xl font-semibold leading-tight sm:text-3xl">Start with one small thing.</h2>
                <p className="lp-night-copy mt-2 max-w-[40ch]">Say it badly. Stay will wait.</p>
              </div>
              <MagneticLink href="/app/today" className="btn btn-primary" data-testid="cta-open">
                Open Stay
              </MagneticLink>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
