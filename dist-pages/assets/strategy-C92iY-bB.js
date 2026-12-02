function withPose(strategy, position, target) {
  return {
    ...strategy,
    measurement: {
      ...strategy.measurement,
      camera: { ...strategy.measurement.camera, position, target }
    }
  };
}
export {
  withPose as w
};
