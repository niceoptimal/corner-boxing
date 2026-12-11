import { useStore } from '../app/store';
import { CalibrationRunner } from '../session/CalibrationRunner';
import { StartGate } from '../session/StartGate';

export function Calibrate() {
  const { saveCalib, back } = useStore();
  return (
    <StartGate title="Calibration" sub="Full body in view, 2–3 m away. You’ll hold your guard, then throw 5 of each punch." onCancel={back}>
      <CalibrationRunner onCancel={back} onDone={async (c) => { await saveCalib(c); back(); }} />
    </StartGate>
  );
}
