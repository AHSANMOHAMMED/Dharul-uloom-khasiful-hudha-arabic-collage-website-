import { useWindowDimensions } from 'react-native';

/**
 * Responsive layout hook for phone vs tablet screens.
 * - phone: < 768px
 * - tablet: >= 768px
 * - largeTablet: >= 1024px
 */
export function useResponsive() {
  const { width, height } = useWindowDimensions();
  const isTablet = width >= 768;
  const isLargeTablet = width >= 1024;
  const columns = isLargeTablet ? 3 : isTablet ? 2 : 1;
  const tileBasis = isLargeTablet ? '23%' : isTablet ? '30%' : '45%';
  const contentMaxWidth = isTablet ? 980 : undefined;

  return {
    width,
    height,
    isTablet,
    isLargeTablet,
    isLandscape: width > height,
    columns,
    tileBasis,
    contentMaxWidth,
  };
}
