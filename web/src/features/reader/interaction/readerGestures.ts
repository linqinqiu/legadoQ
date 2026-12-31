export interface ReaderGestureStart {
  hadSelection: boolean
}

export function shouldStartReaderGesture(input: {
  button: number
  loading: boolean
  drawerOpen: boolean
  interactive: boolean
}): boolean {
  return input.button === 0 && !input.loading && !input.drawerOpen && !input.interactive
}

export function shouldFinishReaderGesture(
  start: ReaderGestureStart | null,
  input: { button: number; interactive: boolean; startInteractive: boolean },
): boolean {
  return !!start && input.button === 0 && !input.interactive && !input.startInteractive && !start.hadSelection
}
