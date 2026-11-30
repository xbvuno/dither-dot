import { Pin } from 'lucide-react';
import MacroSection from '../components/ui/MacroSection';
import usePinnedStore from '../stores/ui/pinnedStore';
import useAccordion from '../hooks/useAccordion';
import { PINNED_SECTIONS } from '../constants/pinnedRegistry';
import { getPinnedControl } from '../components/controls/controlRegistry';
import { usePinnedSectionStatus } from '../components/controls/sliderBindings';
import ControlSection, { ControlLabel, ControlRow } from '../components/ui/ControlSection';

const EMPTY_PINS = [];

export default function PinnedPage() {
  // Only ids that still map to a control are rendered or counted.
  const storedPinnedIds = usePinnedStore((s) => s.pinnedIds) || EMPTY_PINS;
  const pinnedIds = storedPinnedIds.filter((id) => getPinnedControl(id));

  const [openSections, toggleSection] = useAccordion('dither-dot:open-sections-pinned', {
    colors: true,
    noise: true,
    blur: true,
    aspectRatio: true,
    cropping: true,
    resize: true,
    palette: true,
    dither: true,
    export: true,
  });

  // Pinned ids per section, in the section's control order.
  const pinIdsBySection = {};
  for (const section of PINNED_SECTIONS) {
    pinIdsBySection[section.id] = section.pinIds.filter((id) => pinnedIds.includes(id));
  }

  // Modified & reset per section, over the pinned controls only.
  const sectionStatus = usePinnedSectionStatus(pinIdsBySection);

  return (
    <div>
      <MacroSection title="PINNED">
        <ControlSection>
          {pinnedIds.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 'var(--space-5) var(--space-3) var(--space-5)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
              <Pin size={36} strokeWidth={1.3} style={{ opacity: 0.35, marginBottom: '1.35rem' }} />
              <ControlLabel>
                NO PINNED SLIDERS
              </ControlLabel>
              <p
                style={{
                  fontSize: 'var(--text-xs)',
                  color: 'var(--color-text-muted)',
                  textAlign: 'center',
                  margin: '0 auto',
                  maxWidth: '220px',
                  lineHeight: 1.45,
                  letterSpacing: '0.04em',
                }}
              >
                SELECT ANY SLIDER AND CLICK THE PIN BUTTON TO ADD IT HERE
              </p>
            </div>
          ) : (
            <ControlRow>
              <ControlLabel>ACTIVE CONTROLS</ControlLabel>
              <span style={{ fontSize: 'var(--text-sm)', letterSpacing: '0.04em' }}>
                {pinnedIds.length} {pinnedIds.length === 1 ? 'SLIDER' : 'SLIDERS'}
              </span>
            </ControlRow>
          )}
        </ControlSection>
      </MacroSection>

      {PINNED_SECTIONS.map((section) => {
        const ids = pinIdsBySection[section.id];
        if (ids.length === 0) return null;
        const { isModified, reset } = sectionStatus[section.id];
        return (
          <MacroSection
            key={section.id}
            title={section.title}
            collapsible
            isOpen={openSections[section.id] !== false}
            onToggle={() => toggleSection(section.id)}
            isModified={isModified}
            onReset={reset}
          >
            <ControlSection>
              {ids.map((id) => {
                const Control = getPinnedControl(id);
                return <Control key={id} pinId={id} isPinnedPage />;
              })}
            </ControlSection>
          </MacroSection>
        );
      })}
    </div>
  );
}
