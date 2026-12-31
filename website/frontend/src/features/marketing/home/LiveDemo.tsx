import { useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { AvatarStage } from "@/features/studio/components/avatar-stage";
import { HangerBar } from "@/features/studio/components/hanger-bar";
import { ProductPanel } from "@/features/studio/components/product-panel";
import { ProductRail } from "@/features/studio/components/product-rail";
import { StudioHeader } from "@/features/studio/components/studio-header";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { PixelEdge } from "../components/PixelEdge";
import { AvatarTurn } from "./AvatarTurn";
import {
  AVATAR,
  colourName,
  createSampleCatalogue,
  layerOf,
  LOOKS,
  pieceId,
  PRODUCTS,
  RECENT,
  recentOf,
  WORN,
} from "./sample-product";

const RECENT_ENTRIES = RECENT.map(recentOf);
const LAYERS = { top: layerOf(WORN.top), bottom: layerOf(WORN.bottom) };
const nothing = () => undefined;

/**
 * The studio itself, built from the same components shoppers use, with sample data. Only the avatar
 * responds: the recording has one outfit, so the panels round it are shown but `inert`.
 */
export function LiveDemo() {
  const [catalogue] = useState(createSampleCatalogue);
  const reduceMotion = useReducedMotion();

  return (
    <>
      <PixelEdge blue="below" />
      <section
        className="demo"
        id="mirra-in-action"
        aria-labelledby="demo-title"
        data-ground="blue"
      >
        <div className="demo__copy">
          <h2 id="demo-title">What your shopper sees.</h2>
          <p>
            The Mirra studio, on their own avatar, with every colour, recent try-on and saved look
            beside it. Drag the avatar to see the side and back.
          </p>
        </div>
        <div className="demo__studio app-ui">
          <div inert>
            <StudioHeader
              accountInitial="M"
              profileImageUrl={AVATAR.previewAssetUrl}
              cartCount={0}
              onCartOpen={nothing}
            />
          </div>
          <div className="demo__body">
            <section aria-label="Try-on">
              <div className="demo__rail" inert>
                <QueryClientProvider client={catalogue}>
                  <ProductRail activeProductId={WORN.top.product} onSelect={nothing} />
                </QueryClientProvider>
              </div>
              <AvatarStage
                avatar={AVATAR}
                layers={LAYERS}
                tryOnState="ready"
                failureReason={null}
                onRetry={nothing}
                onMakeSignatureLook={nothing}
                canMakeLook={false}
                tryOnSessionId={null}
                renderId={null}
                figure={<AvatarTurn still={reduceMotion} />}
              />
            </section>
            <div className="demo__panel" inert>
              <ProductPanel
                product={PRODUCTS[0]}
                activeColor={colourName(WORN.top)}
                activeSize="M"
                tryOnState="ready"
                otherLayers={[LAYERS.bottom]}
                onColorChange={nothing}
                onSizeChange={nothing}
                onAddToCart={nothing}
                onUnlockLayer={nothing}
                addToCartBusy={false}
                cartNotice={null}
                titleAs="h3"
              />
            </div>
          </div>
          <div inert>
            <HangerBar
              entries={RECENT_ENTRIES}
              currentRenderId={pieceId(WORN.top)}
              looks={LOOKS}
              appliedLookId={null}
              onRestore={nothing}
              onApplyLook={nothing}
              onRemoveLook={nothing}
            />
          </div>
        </div>
      </section>
      <PixelEdge blue="above" />
    </>
  );
}
