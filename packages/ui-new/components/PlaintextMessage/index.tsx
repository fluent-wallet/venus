import { useTheme } from '@react-navigation/native';
import { StyleSheet, Text, View } from 'react-native';

export const PlaintextMessage = ({ data }: { data: object | undefined }) => {
  const { colors } = useTheme();
  if (data === undefined) return null;

  const isArray = Array.isArray(data);
  const entries: [string, unknown][] = Object.entries(data);
  const textStyle = { color: colors.textPrimary };
  if (!entries.length) return <Text style={textStyle}>{isArray ? '[]' : '{}'}</Text>;

  return entries.map(([key, value]) => {
    const nested = value !== null && typeof value === 'object';
    const label = isArray ? `[${key}]` : key;

    return (
      <View key={key} style={nested ? undefined : styles.row}>
        <Text style={textStyle}>{label}: </Text>
        {nested ? (
          <View style={styles.nested}>
            <PlaintextMessage data={value} />
          </View>
        ) : (
          <Text style={[textStyle, styles.value]}>{String(value)}</Text>
        )}
      </View>
    );
  });
};

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  value: { flex: 1 },
  nested: { paddingStart: 12 },
});
