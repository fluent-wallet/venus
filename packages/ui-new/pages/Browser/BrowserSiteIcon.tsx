import DefaultSiteIcon from '@assets/images/browser-site-default.webp';
import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

export function BrowserSiteIcon({ url, size = 40 }: { url?: string; size?: number }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const iconStyle = [styles.siteIcon, { width: size, height: size, borderRadius: size / 2 }];

  return (
    <View style={iconStyle}>
      {!url || failedUrl === url ? (
        <Image source={DefaultSiteIcon} style={iconStyle} contentFit="contain" cachePolicy="memory" />
      ) : (
        <Image source={url} style={iconStyle} contentFit="contain" cachePolicy="disk" onError={() => setFailedUrl(url)} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  siteIcon: {
    overflow: 'hidden',
  },
});
