/** Computed visible slice for a virtualized table or log viewport (RFC-001 §12.5). */
export interface VirtualWindow {
  readonly startIndex: number;
  readonly endIndex: number;
  readonly topSpacerPx: number;
  readonly bottomSpacerPx: number;
  readonly totalHeightPx: number;
}

/**
 * Pure row-virtualization window calculator enabling 60 fps scrolling over 10k+ rows.
 */
export function computeVirtualWindow(
  totalRows: number,
  rowHeightPx: number,
  viewportHeightPx: number,
  scrollTopPx: number,
  overscan = 6,
): VirtualWindow {
  if (totalRows <= 0 || rowHeightPx <= 0) {
    return {
      startIndex: 0,
      endIndex: 0,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      totalHeightPx: 0,
    };
  }

  const totalHeightPx = totalRows * rowHeightPx;
  const clampedScroll = Math.max(0, Math.min(scrollTopPx, totalHeightPx));
  const firstVisible = Math.floor(clampedScroll / rowHeightPx);
  const visibleCount = Math.max(1, Math.ceil(Math.max(rowHeightPx, viewportHeightPx) / rowHeightPx));

  const startIndex = Math.max(0, firstVisible - overscan);
  const endIndex = Math.min(totalRows, firstVisible + visibleCount + overscan);
  const topSpacerPx = startIndex * rowHeightPx;
  const bottomSpacerPx = Math.max(0, (totalRows - endIndex) * rowHeightPx);

  return {
    startIndex,
    endIndex,
    topSpacerPx,
    bottomSpacerPx,
    totalHeightPx,
  };
}
