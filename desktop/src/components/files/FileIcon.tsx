import React, { useState } from "react";
import { Folder, File } from "lucide-react";

interface FileIconProps {
  iconBase64?: string;
  isDir: boolean;
  className?: string;
}

export const FileIcon: React.FC<FileIconProps> = ({
  iconBase64,
  isDir,
  className = "w-5 h-5",
}) => {
  const [hasError, setHasError] = useState(false);

  if (iconBase64 && !hasError) {
    return (
      <img
        src={iconBase64}
        alt=""
        onError={() => setHasError(true)}
        className={`${className} object-contain select-none pointer-events-none flex-shrink-0`}
        loading="eager"
        decoding="async"
        draggable={false}
      />
    );
  }

  if (isDir) {
    return (
      <Folder className={`${className} text-primary fill-primary/15 flex-shrink-0`} />
    );
  }

  return <File className={`${className} text-muted-foreground flex-shrink-0`} />;
};
