import { friendlyErrorMessage } from "@/utils/userFacingError";
import { useEffect, useState } from "react";
import { CalendarDays, Check } from "lucide-react-native";
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { colors, radius, spacing, touchTarget } from "@/theme/tokens";

type AlertButton = { text?: string; onPress?: () => void; style?: "default" | "cancel" | "destructive" };
type AlertOptions = { cancelable?: boolean; onDismiss?: () => void };
type AlertRequest = {
  title: string;
  message?: string;
  buttons: AlertButton[];
  options?: AlertOptions;
  variant?: "checkInSuccess";
  displayName?: string;
  meetingTitle?: string;
  meetingStartsAt?: string;
};

const queue: AlertRequest[] = [];
let notify: (() => void) | null = null;

function safeMessage(message?: string) {
  return message ? friendlyErrorMessage(message, undefined, true) : "";
}

function meetingDate(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  return new Date(value).toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export const Alert = {
  alert(title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions) {
    queue.push({ title, message: safeMessage(message), buttons: buttons?.length ? buttons : [{ text: "Đóng" }], options });
    notify?.();
  },
  checkInSuccess(displayName: string | undefined, meetingTitle: string, meetingStartsAt?: string) {
    queue.push({
      title: "Check-in thành công",
      buttons: [{ text: "Đóng" }],
      variant: "checkInSuccess",
      displayName: displayName?.trim() || "bạn",
      meetingTitle: meetingTitle.trim() || "cuộc họp",
      meetingStartsAt,
    });
    notify?.();
  },
};

export function AppAlertHost() {
  const [current, setCurrent] = useState<AlertRequest | null>(null);
  const currentMeetingDate = current?.variant === "checkInSuccess" ? meetingDate(current.meetingStartsAt) : "";

  useEffect(() => {
    notify = () => setCurrent((shown) => shown || queue.shift() || null);
    notify();
    return () => { notify = null; };
  }, []);

  const dismiss = (button?: AlertButton) => {
    if (!current) return;
    const callback = button?.onPress || current.options?.onDismiss;
    setCurrent(queue.shift() || null);
    if (callback) setTimeout(callback, 0);
  };
  const cancel = () => {
    if (!current) return;
    const cancelButton = current.buttons.find((button) => button.style === "cancel");
    if (cancelButton) dismiss(cancelButton);
    else if (current.options?.cancelable) dismiss();
  };

  return <Modal visible={Boolean(current)} transparent animationType="fade" statusBarTranslucent onRequestClose={cancel}>
    <View style={styles.overlay}>
      <Pressable accessibilityLabel="Đóng thông báo" onPress={cancel} style={styles.backdrop} />
      {current ? current.variant === "checkInSuccess" ? <View accessibilityViewIsModal style={[styles.dialog, styles.checkInDialog]}>
        <ScrollView contentContainerStyle={styles.checkInContent} showsVerticalScrollIndicator={false} style={styles.checkInScroll}>
          <View style={styles.checkInHeader}>
            <Image source={require("../../assets/images/igen-connect-transparent.png")} style={styles.checkInLogo} resizeMode="contain" accessibilityLabel="iGen Connect" />
            <View style={styles.checkInBadge}><Text style={styles.checkInBadgeText}>CHECK-IN BUỔI HỌP</Text></View>
          </View>
          <View style={styles.meetingContext}>
            <Text style={styles.meetingTitle}>{current.meetingTitle}</Text>
            {currentMeetingDate ? <View style={styles.meetingDateRow}><CalendarDays color={colors.primary} size={21} /><Text style={styles.meetingDate}>{currentMeetingDate}</Text></View> : null}
          </View>
          <View style={styles.successHalo}>
            <View style={styles.successRing}><Check color={colors.success} size={32} strokeWidth={3} /></View>
          </View>
          <View style={styles.successCopy}>
            <Text accessibilityRole="header" style={styles.successHeading}>Check-in thành công,</Text>
            <Text style={styles.successWelcome}>Chào mừng</Text>
            <Text style={styles.successName}>{current.displayName}!</Text>
            <Text style={styles.successMessage}>Thông tin tham dự của bạn đã được ghi nhận.</Text>
          </View>
          <View style={styles.successHint}><Text style={styles.successHintText}>Bạn có thể đóng thông báo và chờ MC mời phát biểu.</Text></View>
        </ScrollView>
        <View style={styles.checkInActions}>
          {current.buttons.map((button, index) => <Pressable key={`${button.text || "action"}-${index}`} accessibilityRole="button" onPress={() => dismiss(button)} style={({ pressed }) => [styles.action, styles.checkInAction, pressed && styles.actionPressed]}>
            <Text style={[styles.actionText, styles.checkInActionText]}>{button.text || "Đóng"}</Text>
          </Pressable>)}
        </View>
      </View> : <View accessibilityViewIsModal style={styles.dialog}>
        <Text style={styles.title}>{current.title}</Text>
        {current.message ? <Text style={styles.message}>{current.message}</Text> : null}
        <View style={[styles.actions, current.buttons.length > 2 && styles.actionsStacked]}>
          {current.buttons.map((button, index) => <Pressable key={`${button.text || "action"}-${index}`} accessibilityRole="button" onPress={() => dismiss(button)} style={[styles.action, button.style === "destructive" && styles.destructiveAction]}>
            <Text style={[styles.actionText, button.style === "cancel" && styles.cancelText, button.style === "destructive" && styles.destructiveText]}>{button.text || "Đóng"}</Text>
          </Pressable>)}
        </View>
      </View> : null}
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  overlay: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.overlay, paddingHorizontal: spacing.lg },
  backdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  dialog: { width: "100%", maxWidth: 360, borderRadius: radius.xl, backgroundColor: colors.surface, padding: spacing.lg, gap: spacing.md, overflow: "hidden" },
  checkInDialog: { width: "100%", maxWidth: 420, maxHeight: "90%", padding: 0, gap: 0 },
  checkInScroll: { flexShrink: 1 },
  checkInContent: { flexGrow: 1, justifyContent: "space-between", alignItems: "center", gap: spacing.lg, padding: spacing.xl },
  checkInHeader: { width: "100%", flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  checkInLogo: { width: 108, height: 56, flexShrink: 1 },
  checkInBadge: { maxWidth: 148, minHeight: 46, justifyContent: "center", borderRadius: radius.pill, backgroundColor: colors.primarySoft, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  checkInBadgeText: { color: colors.text, fontSize: 11, lineHeight: 15, fontWeight: "800" },
  meetingContext: { width: "100%", gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, paddingBottom: spacing.lg },
  meetingTitle: { color: colors.text, fontSize: 25, lineHeight: 31, fontWeight: "900" },
  meetingDateRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  meetingDate: { color: colors.muted, fontSize: 16, lineHeight: 21 },
  successHalo: { width: 112, height: 112, alignItems: "center", justifyContent: "center", borderRadius: radius.pill, backgroundColor: colors.primarySoft },
  successRing: { width: 66, height: 66, alignItems: "center", justifyContent: "center", borderWidth: 3, borderColor: colors.success, borderRadius: radius.pill, backgroundColor: colors.surface },
  successCopy: { width: "100%", alignItems: "center", gap: spacing.xs },
  successHeading: { color: colors.success, fontSize: 25, lineHeight: 31, fontWeight: "900", textAlign: "center" },
  successWelcome: { color: colors.success, fontSize: 24, lineHeight: 30, fontWeight: "800", textAlign: "center" },
  successName: { color: colors.accentRose, fontSize: 27, lineHeight: 34, fontWeight: "900", textAlign: "center" },
  successMessage: { marginTop: spacing.sm, color: colors.muted, fontSize: 14, lineHeight: 21, textAlign: "center" },
  successHint: { width: "100%", borderRadius: radius.xl, backgroundColor: colors.primarySoft, padding: spacing.lg },
  successHintText: { color: colors.text, fontSize: 14, lineHeight: 21, textAlign: "center" },
  checkInActions: { width: "100%", paddingHorizontal: spacing.xl, paddingTop: spacing.xs, paddingBottom: spacing.xl },
  checkInAction: { minHeight: touchTarget, backgroundColor: colors.primarySoft },
  checkInActionText: { color: colors.text },
  actionPressed: { opacity: 0.72 },
  title: { color: colors.text, fontSize: 17, fontWeight: "700" },
  message: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  actions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.xs },
  actionsStacked: { flexDirection: "column" },
  action: { flex: 1, minHeight: touchTarget, alignItems: "center", justifyContent: "center", borderRadius: radius.md, backgroundColor: colors.background, paddingHorizontal: spacing.sm },
  destructiveAction: { backgroundColor: "#FDECEF" },
  actionText: { color: colors.primaryDark, fontSize: 14, fontWeight: "600", textAlign: "center" },
  cancelText: { color: colors.muted },
  destructiveText: { color: colors.danger },
});
