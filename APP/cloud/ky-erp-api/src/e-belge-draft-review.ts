// Read-only operator queue. No new status or stored data; source is current canonical payload.
export const draftReviewPredicate=`state='DRAFT' AND CASE WHEN NOT json_valid(payload) THEN 1
 WHEN COALESCE(json_type(payload,'$.blockingWarnings'),'')<>'array' THEN 1
 ELSE json_array_length(payload,'$.blockingWarnings')>0 END`;
