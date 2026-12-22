import axios from "axios";

const pendingRequests = new Map();

export const getSharedNotificationRequest = (endpoint) => {
  const pending = pendingRequests.get(endpoint);
  if (pending) return pending;

  const request = axios.get(endpoint).finally(() => {
    if (pendingRequests.get(endpoint) === request) pendingRequests.delete(endpoint);
  });
  pendingRequests.set(endpoint, request);
  return request;
};
