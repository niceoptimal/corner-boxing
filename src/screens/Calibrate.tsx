import { useStore } from '../app/store';
import { distance } from '../data/settings';
import { StartGate } from '../session/StartGate';
import { toast } from '../ui/sheet';
import { Live } from './Live';
import { CalibrationRunner } from './lazy';

export function Calibrate() {
  const { saveCalib, back, settings } = useStore();
  return (
    <Live what="calibration" onLeave={back}>
      <StartGate title="Calibration" sub={`Prop the phone up ${distance(2.5, settings.units)} away and step back until it sees you from head to hips. You’ll hold your guard, then throw 5 of each punch.`} onCancel={back}>
        <CalibrationRunner onCancel={back} onDone={async (c) => {
          try { await saveCalib(c); toast('Calibrated. Tracking now fits you.', 'good'); } catch { toast('Calibrated, but it couldn’t be saved. Your phone’s storage may be full.', 'bad'); }
          back();
        }} />
      </StartGate>
    </Live>
  );
}
