// Playwright init script for the generated pair only. Keep it self-contained:
// this runs in the page, never in the production bundle.
export function traceMatch(views) {
  const frames = window.matchTrace = [];
  const check = new OffscreenCanvas(1280, 720).getContext('2d');
  const proto = Object.getPrototypeOf(check);
  const draw = proto.drawImage;
  const encode = VideoEncoder.prototype.encode;

  function marker(ctx, angle) {
    const row = ctx.getImageData(0, 108, 1280, 1).data;
    const view = views[angle];
    return view.sample_coordinates.reduce((id, [x]) => {
      const column = Math.round(640 + (x - view.display_width / 2) * 720 / view.display_height);
      return 2 * id + Number(row[4 * column] > 128);
    }, 0);
  }

  proto.drawImage = function (source, ...args) {
    const result = draw.call(this, source, ...args);
    if (this.canvas.width === 1280 && source.width === 1280 && source.getContext) {
      const angle = frames.length >= 30 && frames.length < 84 ? 'b' : 'a';
      frames.push({ angle, fitted: marker(source.getContext('2d'), angle), composite: marker(this, angle) });
    }
    return result;
  };
  VideoEncoder.prototype.encode = function (frame, ...args) {
    const index = Math.round(frame.timestamp * 30 / 1e6);
    if (frame.displayWidth === 1280 && frames[index]) {
      draw.call(check, frame, 0, 0);
      frames[index].encoder = marker(check, frames[index].angle);
    }
    return encode.call(this, frame, ...args);
  };
}
