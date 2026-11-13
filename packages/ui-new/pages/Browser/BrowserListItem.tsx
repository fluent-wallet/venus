import Text from '@components/Text';
import { useTheme } from '@react-navigation/native';
import { type ReactNode, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { Pressable } from 'react-native-gesture-handler';
import Swipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';

type Props = {
  title: string;
  url: string;
  icon: ReactNode;
  onPress: () => void;
  onDelete?: () => void;
  onSwipeOpen?: (closeRow: () => void) => void;
};

export function BrowserListItem({ title, url, icon, onPress, onDelete, onSwipeOpen }: Props) {
  const { colors, palette } = useTheme();
  const { t } = useTranslation();
  const swipeable = useRef<SwipeableMethods>(null);
  const closeRow = useCallback(() => {
    swipeable.current?.close();
  }, []);
  const deleteItem = useCallback(() => {
    closeRow();
    onDelete?.();
  }, [closeRow, onDelete]);
  const formatDisplayUrl = useCallback((address: string) => {
    const parsedUrl = new URL(address);
    return parsedUrl.href.replace(`${parsedUrl.protocol}//`, '');
  }, []);

  const content = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityActions={onDelete ? [{ name: 'delete', label: t('common.delete') }] : undefined}
      onAccessibilityAction={
        onDelete
          ? ({ nativeEvent }) => {
              if (nativeEvent.actionName === 'delete') deleteItem();
            }
          : undefined
      }
      onPress={onPress}
      style={({ pressed }) => [styles.content, { backgroundColor: pressed ? colors.underlay : colors.bgPrimary }]}
    >
      {icon}
      <View style={styles.details}>
        <Text numberOfLines={1} style={[styles.name, { color: colors.textPrimary }]}>
          {title}
        </Text>
        <Text numberOfLines={1} style={[styles.url, { color: colors.textSecondary }]}>
          {formatDisplayUrl(url)}
        </Text>
      </View>
    </Pressable>
  );

  if (!onDelete) return <View style={styles.row}>{content}</View>;

  return (
    <Swipeable
      ref={swipeable}
      containerStyle={styles.row}
      dragOffsetFromLeft={20}
      dragOffsetFromRight={-20}
      overshootRight={false}
      onSwipeableWillOpen={() => onSwipeOpen?.(closeRow)}
      renderRightActions={() => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.delete')}
          onPress={deleteItem}
          style={({ pressed }) => [styles.deleteButton, { backgroundColor: colors.down, opacity: pressed ? 0.8 : 1 }]}
        >
          <Text style={[styles.deleteText, { color: palette.white }]}>{t('common.delete')}</Text>
        </Pressable>
      )}
    >
      {content}
    </Swipeable>
  );
}

const styles = StyleSheet.create({
  row: {
    marginHorizontal: -8,
    marginBottom: 4,
    borderRadius: 8,
    overflow: 'hidden',
  },
  content: {
    flexDirection: 'row',
    gap: 8,
    minHeight: 64,
    paddingVertical: 12,
    paddingHorizontal: 8,
  },
  details: {
    flex: 1,
    gap: 5,
  },
  name: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '600',
  },
  url: {
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '300',
  },
  deleteButton: {
    width: 80,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
