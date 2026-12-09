export async function uploadTaskAttachment(taskId: string, file: File) {
  const mimeType = file.type || "application/octet-stream";

  const presignRes = await fetch("/api/attachments/presign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ taskId, fileName: file.name, mimeType, fileSize: file.size }),
  });
  const presignData = await presignRes.json();
  if (!presignRes.ok) throw new Error(presignData.error || "Failed to get upload URL");

  const uploadRes = await fetch(presignData.uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": mimeType, "Content-Length": file.size.toString() },
    body: file,
  });
  if (!uploadRes.ok) throw new Error("Failed to upload file to storage");

  const saveRes = await fetch("/api/attachments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ taskId, fileName: file.name, fileUrl: presignData.publicUrl, fileSize: file.size, mimeType }),
  });
  const saveData = await saveRes.json();
  if (!saveRes.ok) throw new Error(saveData.error || "Failed to save attachment");

  return saveData.attachment;
}
