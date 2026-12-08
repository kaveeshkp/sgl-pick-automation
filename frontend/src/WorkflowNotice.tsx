type Props = {title: string; children: React.ReactNode; tone?: 'info' | 'success' | 'warning'};

export function WorkflowNotice({title,children,tone='info'}: Props) {
  return <div className={`workflow-notice notice-${tone}`} role="status"><strong>{title}</strong><span>{children}</span></div>;
}

export function FileStatus({file}: {file?: File}) {
  return <span className={`file-status ${file?'file-selected':''}`}>{file
    ? <><b>Selected</b><span>{file.name}</span><small>{(file.size/1024).toFixed(0)} KB</small></>
    : <><b>Required</b><span>No file selected</span></>}</span>;
}
