type Sensor = { start: () => Promise<void> };

/** Invoke directly from the start/retake tap. Both permission requests must run
 * before any await or network call consumes iPhone's user activation. Keep these
 * same sensor instances when handing the session to the camera screen. */
export function startInspectionSensors(heading: Sensor, motion: Sensor): Promise<void> {
  const requests = [heading, motion].map(sensor => {
    try { return sensor.start(); } catch { return Promise.resolve(); }
  });
  return Promise.allSettled(requests).then(() => undefined);
}
